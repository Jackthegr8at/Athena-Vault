import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import type { Database } from "./client";
import { cashFlowPeriods, rrqYearLimitOverrides, rrqYearLimits, salarySnapshots, salaryYears } from "./drizzle-schema";
import { createSalaryTrackingRepository } from "./salary-tracking";

const ownerId = "synthetic-owner";
const now = new Date("2026-01-01T00:00:00Z");
const years = [2026, 2025].map((taxYear) => ({
  id: `year-${taxYear}`, ownerId, taxYear, annualBaseMinor: 8_000_000, status: taxYear === 2025 ? "finalized" as const : "in_progress" as const,
  finalFederalMinor: taxYear === 2025 ? 7_000_000 : null, payPeriodsPerYearOverride: 26, note: null, createdAt: now, updatedAt: now,
}));
const snapshots = [2025, 2026].flatMap((year) => ["a", "b"].map((id, index) => ({
  id: `${year}-${id}`, ownerId, salaryYearId: `year-${year}`, snapshotOn: `${year}-06-01`,
  federalCumulativeMinor: 1_000_000 + index * 100_000, provincialCumulativeMinor: 900_000 + index * 100_000,
  completedPayNumber: 10 + index, completedPayNumberOverride: null,
  rrqContributionYtdMinor: year === 2025 && id === "a" ? 20_000 : null,
  note: null, createdAt: now, updatedAt: now,
})));

function fixture() {
  const calls: { table: unknown; params: unknown[]; ranked: boolean }[] = [];
  const dialect = new PgDialect();
  const rankDefinitions: unknown[] = [];
  const ranked = { salaryYearId: salarySnapshots.salaryYearId, federalCumulativeMinor: salarySnapshots.federalCumulativeMinor, completedPayNumber: salarySnapshots.completedPayNumber, rank: salarySnapshots.completedPayNumber, ranked: true };
  function select(selection?: unknown) {
    let table: unknown;
    let condition: Parameters<PgDialect["sqlToQuery"]>[0];
    const query = {
      from(value: unknown) { table = value; return query; },
      where(value: typeof condition) { condition = value; return query; },
      orderBy() { return query; }, limit() { return query; },
      then(resolve: (rows: unknown[]) => unknown) {
        const params = condition ? dialect.sqlToQuery(condition).params : [];
        calls.push({ table, params, ranked: table === ranked });
        let rows: unknown[] = [];
        if (table === salaryYears) rows = years;
        if (table === cashFlowPeriods) rows = [{ payDate: "2026-01-02" }];
        if (table === ranked) rows = [snapshots[1], snapshots[3]];
        if (table === salarySnapshots) rows = selection ? [{ id: snapshots[0]!.id }] : snapshots.filter((row) => !params.some((p) => String(p).startsWith("year-")) || params.includes(row.salaryYearId));
        if (table === rrqYearLimits || table === rrqYearLimitOverrides) rows = [];
        return Promise.resolve(resolve(rows));
      },
    };
    return query;
  }
  const db = { select, with: () => ({ select }), $with: () => ({ as: (query: unknown) => { rankDefinitions.push(query); return ranked; } }) } as unknown as Database;
  return { db, calls, rankDefinitions };
}

describe("selected salary year page data", () => {
  it("matches full-history summaries and selected detail while retaining unselected RRQ observations", async () => {
    const { db, calls } = fixture();
    const repository = createSalaryTrackingRepository(db);
    const full = await repository.listByOwner(ownerId);
    calls.length = 0;
    const page = await repository.getPageData(ownerId, { currentTaxYear: 2026, requestedTaxYear: 2026 });
    expect(page.selectedYear).toEqual(full.find((year) => year.taxYear === 2026));
    expect(page.years).toEqual(full.map(({ id, taxYear, status, finalFederalMinor, federalCumulativeMinor, federalProjectedYearEndMinor }) => ({ id, taxYear, status, finalFederalMinor, federalCumulativeMinor, federalProjectedYearEndMinor })));
    expect(page.hasRrqHistory).toBe(true); // observation is in 2025, not the latest snapshot.
    expect(page.years.every((year) => !("snapshots" in year) && !("rrqContributionTracker" in year))).toBe(true);
    const detail = calls.filter((call) => call.table === salarySnapshots && call.params.includes("year-2026") && !call.params.includes("year-2025"));
    expect(detail).toHaveLength(1);
    expect(detail[0]?.params).toContain(ownerId);
    expect(calls).toHaveLength(7);
  });

  it("selects missing valid years without inventing detail, and falls back from out-of-range years", async () => {
    const { db } = fixture();
    const repository = createSalaryTrackingRepository(db);
    expect((await repository.getPageData(ownerId, { currentTaxYear: 2026, requestedTaxYear: 2024 })).selectedYear).toBeNull();
    expect((await repository.getPageData(ownerId, { currentTaxYear: 2026, requestedTaxYear: 1900 })).selectedTaxYear).toBe(2026);
    expect((await repository.getPageData(ownerId, { currentTaxYear: 2026, requestedTaxYear: Number.NaN })).availableYears).toEqual([2024, 2025, 2026, 2027]);
  });
});
