import { afterEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../client";
import { accounts, auditEvents, balanceSnapshots, cashFlowPeriods, recurringCashFlowSeries } from "../drizzle-schema";
import { recurringCashFlowOccurrencesBetween } from "../recurring-cash-flow";
import { createAccountTimelineRepository } from "./account-timeline";
import { syncGeneratedRecurringOccurrences } from "./cash-flow";
import { cashFlowEndingBalancesByAccountAndPayDate, recalculateAccountProjection } from "./shared";

vi.mock("./cash-flow", () => ({ syncGeneratedRecurringOccurrences: vi.fn() }));
vi.mock("./shared", async (original) => ({
  ...await original<typeof import("./shared")>(),
  cashFlowEndingBalancesByAccountAndPayDate: vi.fn(() => new Map()),
  recalculateAccountProjection: vi.fn(),
}));

function calendar(lastPayday: string) {
  const periods = [{ payDate: lastPayday, endsOn: lastPayday, currency: "CAD" }];
  const tx = {
    select() {
      return { from(table: unknown) {
        return { where() {
          if (table === cashFlowPeriods) return { orderBy: () => ({ limit: () => periods.slice(-1) }) };
          if (table === recurringCashFlowSeries) return [{ id: "salary" }, { id: "bill" }];
          if (table === accounts) return [{ id: "cash", currency: "CAD", useCashFlowPlannedTimeline: true }];
          if (table === balanceSnapshots) return { orderBy: () => [{ accountId: "cash", asOf: lastPayday, balanceMinor: 100 }] };
          throw new Error("Unexpected select");
        } };
      } };
    },
    insert(table: unknown) {
      return { values(rows: typeof periods) {
        if (table === cashFlowPeriods) periods.push(...rows);
        else if (table === balanceSnapshots) return { onConflictDoNothing: () => ({ returning: () => rows }) };
        else expect(table).toBe(auditEvents);
      } };
    },
  };
  return createAccountTimelineRepository({ transaction: (run: (db: typeof tx) => unknown) => run(tx) } as unknown as Database);
}

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("forward Cash Flow range on account calendar extension", () => {
  it("reconciles the previous payday and fills the final interval across two extensions", async () => {
    vi.useFakeTimers().setSystemTime(new Date("2026-12-16T12:00:00Z"));
    const repository = calendar("2027-01-06");
    await repository.extendTimeline("owner", "2027-01-31");
    await repository.extendTimeline("owner", "2027-12-31");
    await repository.extendTimeline("owner", "2027-12-31");
    const calls = vi.mocked(syncGeneratedRecurringOccurrences).mock.calls;
    expect(calls).toHaveLength(4);
    const ranges = calls.filter((call) => call[2] === "salary").map(([, , , start, end, options]) => {
      expect(options).toMatchObject({ preserveExistingRows: true, deferProjectionRefresh: true });
      return [start, end] as const;
    });
    expect(ranges).toEqual([["2027-01-06", "2027-02-16"], ["2027-02-03", "2028-01-18"]]);
    const salaries = new Set(ranges.flatMap(([start, end]) => recurringCashFlowOccurrencesBetween({
      startsOn: "2026-12-23", endsOn: null, frequency: "biweekly", weekdayAdjustment: "none",
    }, start, end)));
    expect([...salaries].filter((date) => date.startsWith("2027-"))).toHaveLength(26);
    expect(cashFlowEndingBalancesByAccountAndPayDate).toHaveBeenCalledTimes(2);
    expect(vi.mocked(recalculateAccountProjection).mock.calls.map((call) => call[3].fromDate)).toEqual(["2027-01-06", "2027-02-03"]);
  });

  it("does not regenerate earlier dates when the last payday is in the past", async () => {
    vi.useFakeTimers().setSystemTime(new Date("2027-01-09T01:00:00Z"));
    await calendar("2027-01-06").extendTimeline("owner", "2027-01-20");
    expect(vi.mocked(syncGeneratedRecurringOccurrences).mock.calls[0]?.[3]).toBe("2027-01-08");
  });
});
