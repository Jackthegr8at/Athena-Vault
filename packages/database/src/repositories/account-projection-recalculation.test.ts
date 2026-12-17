import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import type { Database } from "../client";
import { addIsoDays, type ProjectionSnapshot } from "../account-contributions";
import { accounts, annualBudgets, annualExpensePayments, annualExpenseValues, balanceSnapshots } from "../drizzle-schema";
import { recalculateAccountProjection, type AccountProjectionPreloadedData } from "./shared";

const ownerId = "00000000-0000-4000-8000-000000000011";
const accountId = "00000000-0000-4000-8000-000000000012";
const periodDates = ["2026-12-09", "2026-12-23", "2027-01-06", "2027-01-20", "2027-02-03"];
const preloaded: AccountProjectionPreloadedData = {
  periods: periodDates.map((date) => ({ id: date, label: "Synthetic period", payDate: date, startsOn: date, endsOn: addIsoDays(date, 13) })),
  contributionRules: new Map([[accountId, []]]),
};
const fullRequest = { fromDate: "2026-12-03", futureAfter: "2026-12-02" };
const extensionRequest = { fromDate: "2027-01-20", futureAfter: null };

function fixture(cashFlow = false, payments: readonly { id: string; annualExpenseValueId: string; paymentOn: string; amountMinor: number }[] = [], undated = false) {
  const snapshots: ProjectionSnapshot[] = [
    { id: "actual", asOf: "2026-12-02", balanceMinor: 100_000, status: "actual", isGenerated: false },
    ...periodDates.map((asOf) => ({ id: asOf, asOf, balanceMinor: 100_000, status: "planned" as const, isGenerated: true })),
  ];
  const writes: string[] = [];
  const dialect = new PgDialect();
  function select() {
    let table: unknown;
    let where: Parameters<PgDialect["sqlToQuery"]>[0];
    const query = {
      from(value: unknown) { table = value; return query; },
      where(value: typeof where) { where = value; return query; },
      orderBy() { return query; }, limit() { return query; }, innerJoin() { return query; },
      then(resolve: (rows: unknown[]) => unknown) {
        expect(dialect.sqlToQuery(where).params).toContain(ownerId);
        if (table === accounts) return Promise.resolve(resolve([{ id: accountId, currency: "CAD", useCashFlowPlannedTimeline: cashFlow }]));
        if (table === balanceSnapshots) return Promise.resolve(resolve(snapshots.map((row) => ({ ...row }))));
        if (table === annualBudgets) return Promise.resolve(resolve([{ id: "synthetic-budget" }]));
        if (table === annualExpensePayments) return Promise.resolve(resolve(payments.map((payment) => ({ ...payment }))));
        if (table === annualExpenseValues) return Promise.resolve(resolve([
          { id: "expense-a", taxYear: 2026, amountMinor: 20_000, amountOverrideMinor: null, dueMonthOverride: null, dueDayOverride: null, name: "Synthetic A", dueMonth: 12, dueDay: 5 },
          { id: "expense-b", taxYear: 2026, amountMinor: 60_000, amountOverrideMinor: null, dueMonthOverride: null, dueDayOverride: null, name: "Synthetic B", dueMonth: undated ? null : 12, dueDay: 15 },
          { id: "expense-c", taxYear: 2027, amountMinor: 5_000, amountOverrideMinor: null, dueMonthOverride: null, dueDayOverride: null, name: "Synthetic C", dueMonth: undated ? null : 1, dueDay: 25 },
        ]));
        throw new Error("Unexpected synthetic table");
      },
    };
    return query;
  }
  const db = {
    select,
    insert(table: unknown) {
      expect(table).toBe(balanceSnapshots);
      let pending: Record<string, unknown>[] = [];
      const query = {
        values(rows: Record<string, unknown>[]) { pending = rows; return query; },
        onConflictDoNothing() { return query; },
        returning() {
          return Promise.resolve(pending.map((row) => {
            expect(row.ownerId).toBe(ownerId);
            expect(row.accountId).toBe(accountId);
            const snapshot: ProjectionSnapshot = {
              id: `created-${String(row.asOf)}`, asOf: String(row.asOf), balanceMinor: Number(row.balanceMinor),
              status: "planned", isGenerated: true,
            };
            snapshots.push(snapshot);
            writes.push(snapshot.asOf);
            return { id: snapshot.id };
          }));
        },
      };
      return query;
    },
    execute(query: Parameters<PgDialect["sqlToQuery"]>[0]) {
      const { params } = dialect.sqlToQuery(query);
      expect(params.slice(-2)).toEqual([ownerId, accountId]);
      const changed = [];
      for (let index = 0; index < params.length - 2; index += 3) {
        const row = snapshots.find((snapshot) => snapshot.id === params[index]);
        if (!row || row.status !== "planned" || !row.isGenerated) throw new Error("Attempted protected synthetic update");
        const updated = { ...row, balanceMinor: Number(params[index + 1]), isGenerated: Boolean(params[index + 2]) };
        snapshots.splice(snapshots.indexOf(row), 1, updated);
        writes.push(row.asOf);
        changed.push({ id: row.id });
      }
      return Promise.resolve(changed);
    },
  } as unknown as Database;
  const cashFlowEndings = new Map([[accountId, new Map(periodDates.map((date) => [date, 100_000]))]]);
  return { db, snapshots, writes, cashFlowEndings };
}

describe("account projection recalculation and calendar extension", () => {
  it.each([0, 10_000, 60_000])("keeps dated payments of %i and forecasts only the undated remainder at year end", async (amountMinor) => {
    const { db, snapshots } = fixture(false, amountMinor ? [
      { id: "december", annualExpenseValueId: "expense-b", paymentOn: "2026-12-16", amountMinor },
    ] : [], true);
    const periods = Array.from({ length: 29 }, (_, index) => {
      const payDate = addIsoDays("2026-12-09", index * 14);
      return { id: payDate, label: "Synthetic", startsOn: addIsoDays(payDate, -13), endsOn: payDate, payDate };
    });
    const recalculate = () => recalculateAccountProjection(db, ownerId, accountId, fullRequest, undefined, { ...preloaded, periods });
    await recalculate();
    expect(snapshots.find((row) => row.asOf === "2026-12-23")?.balanceMinor).toBe(80_000 - amountMinor);
    expect(snapshots.filter((row) => row.asOf.startsWith("2027-")).map((row) => row.balanceMinor)).toEqual(Array(26).fill(20_000));
    expect(snapshots.at(-1)).toMatchObject({ asOf: "2028-01-05", balanceMinor: 15_000 });
    expect(await recalculate()).toEqual({ snapshotsCreated: 0, snapshotsUpdated: 0 });
  });

  it.each([10000, 20000])("matches full recalculation after extending past a recorded payment of %i minor units", async (amountMinor) => {
    const { db, snapshots } = fixture(false, [{
      id: "late-payment", annualExpenseValueId: "expense-a", paymentOn: "2027-01-25", amountMinor,
    }]);
    for (let index = snapshots.length - 1; index >= 0; index--) {
      if (snapshots[index]!.asOf > "2027-01-06") snapshots.splice(index, 1);
    }
    await recalculateAccountProjection(db, ownerId, accountId, fullRequest, undefined, {
      ...preloaded, periods: preloaded.periods!.filter((period) => period.payDate <= "2027-01-06"),
    });
    expect(snapshots.find((row) => row.asOf === "2026-12-09")?.balanceMinor).toBe(80000 + amountMinor);
    const prefix = snapshots.map((row) => ({ ...row }));
    await recalculateAccountProjection(db, ownerId, accountId, extensionRequest, undefined, preloaded);
    expect(snapshots.filter((row) => row.asOf < extensionRequest.fromDate)).toEqual(prefix);
    expect(snapshots.at(-1)?.balanceMinor).toBe(15000);
    expect(await recalculateAccountProjection(db, ownerId, accountId, fullRequest, undefined, preloaded))
      .toEqual({ snapshotsCreated: 0, snapshotsUpdated: 0 });
    expect(await recalculateAccountProjection(db, ownerId, accountId, extensionRequest, undefined, preloaded))
      .toEqual({ snapshotsCreated: 0, snapshotsUpdated: 0 });
  });

  it("does not reapply annual expenses when extending a previously recalculated timeline", async () => {
    const { db, snapshots, writes } = fixture();
    await recalculateAccountProjection(db, ownerId, accountId, fullRequest, undefined, preloaded);
    expect(snapshots.map((row) => row.balanceMinor)).toEqual([100_000, 80_000, 20_000, 20_000, 20_000, 15_000]);
    const before = snapshots.map((row) => ({ ...row }));
    writes.length = 0;
    expect(await recalculateAccountProjection(db, ownerId, accountId, extensionRequest, undefined, preloaded))
      .toEqual({ snapshotsCreated: 0, snapshotsUpdated: 0 });
    expect(snapshots).toEqual(before);
    expect(writes).toEqual([]);
    expect(await recalculateAccountProjection(db, ownerId, accountId, extensionRequest, undefined, preloaded))
      .toEqual({ snapshotsCreated: 0, snapshotsUpdated: 0 });
    expect(await recalculateAccountProjection(db, ownerId, accountId, fullRequest, undefined, preloaded))
      .toEqual({ snapshotsCreated: 0, snapshotsUpdated: 0 });
  });

  it("calculates new extension cells from the already-adjusted preceding balance", async () => {
    const { db, snapshots, writes } = fixture();
    await recalculateAccountProjection(db, ownerId, accountId, fullRequest, undefined, preloaded);
    for (const date of ["2027-01-20", "2027-02-03"]) {
      const index = snapshots.findIndex((row) => row.asOf === date);
      snapshots[index] = { ...snapshots[index]!, balanceMinor: 20_000 };
    }
    const prefix = snapshots.filter((row) => row.asOf < extensionRequest.fromDate).map((row) => ({ ...row }));
    writes.length = 0;
    expect(await recalculateAccountProjection(db, ownerId, accountId, extensionRequest, undefined, preloaded))
      .toEqual({ snapshotsCreated: 0, snapshotsUpdated: 1 });
    expect(snapshots.filter((row) => row.asOf < extensionRequest.fromDate)).toEqual(prefix);
    expect(snapshots.at(-1)?.balanceMinor).toBe(15_000);
    expect(writes).toEqual(["2027-02-03"]);
  });

  it("preserves Actual and manual balances and does not replay their earlier expenses", async () => {
    const { db, snapshots } = fixture();
    snapshots.push({ id: "manual", asOf: "2027-01-10", balanceMinor: 50_000, status: "planned", isGenerated: false });
    await recalculateAccountProjection(db, ownerId, accountId, fullRequest, undefined, preloaded);
    const protectedRows = snapshots.filter((row) => row.status === "actual" || !row.isGenerated).map((row) => ({ ...row }));
    expect(snapshots.find((row) => row.asOf === "2027-01-20")?.balanceMinor).toBe(50_000);
    expect(snapshots.find((row) => row.asOf === "2027-02-03")?.balanceMinor).toBe(45_000);
    await recalculateAccountProjection(db, ownerId, accountId, extensionRequest, undefined, preloaded);
    expect(snapshots.filter((row) => row.status === "actual" || !row.isGenerated)).toEqual(protectedRows);
    expect(snapshots.find((row) => row.asOf === "2027-02-03")?.balanceMinor).toBe(45_000);
  });

  it("preserves out-of-range Cash Flow cells while retaining absolute override semantics", async () => {
    const { db, snapshots, writes, cashFlowEndings } = fixture(true);
    await recalculateAccountProjection(db, ownerId, accountId, fullRequest, cashFlowEndings, preloaded);
    const prefix = snapshots.filter((row) => row.asOf < extensionRequest.fromDate).map((row) => ({ ...row }));
    writes.length = 0;
    await recalculateAccountProjection(db, ownerId, accountId, extensionRequest, cashFlowEndings, preloaded);
    expect(snapshots.filter((row) => row.asOf < extensionRequest.fromDate)).toEqual(prefix);
    expect(snapshots.at(-1)?.balanceMinor).toBe(15_000);
    expect(writes).toEqual([]);
  });

  it("creates missing extension rows without replaying expenses in the carried balance", async () => {
    const { db, snapshots, writes } = fixture();
    await recalculateAccountProjection(db, ownerId, accountId, fullRequest, undefined, preloaded);
    for (let index = snapshots.length - 1; index >= 0; index--) {
      if (snapshots[index]!.asOf >= extensionRequest.fromDate) snapshots.splice(index, 1);
    }
    writes.length = 0;
    expect(await recalculateAccountProjection(db, ownerId, accountId, extensionRequest, undefined, preloaded))
      .toEqual({ snapshotsCreated: 2, snapshotsUpdated: 0 });
    expect(snapshots.filter((row) => row.asOf >= extensionRequest.fromDate).map((row) => row.balanceMinor))
      .toEqual([20_000, 15_000]);
    expect(writes).toEqual(["2027-01-20", "2027-02-03"]);
  });

  it("keeps the futureAfter boundary protected even with an earlier fromDate", async () => {
    const { db, snapshots, writes, cashFlowEndings } = fixture(true);
    await recalculateAccountProjection(db, ownerId, accountId, fullRequest, cashFlowEndings, preloaded);
    const prefix = snapshots.filter((row) => row.asOf <= "2027-01-06").map((row) => ({ ...row }));
    writes.length = 0;
    await recalculateAccountProjection(db, ownerId, accountId, {
      fromDate: fullRequest.fromDate, futureAfter: "2027-01-06",
    }, cashFlowEndings, preloaded);
    expect(snapshots.filter((row) => row.asOf <= "2027-01-06")).toEqual(prefix);
    expect(writes).toEqual([]);
  });
});
