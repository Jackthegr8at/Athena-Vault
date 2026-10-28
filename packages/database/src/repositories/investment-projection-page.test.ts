import { afterEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import * as finance from "@athena/finance-engine";
import type { Database } from "../client";
import * as schema from "../drizzle-schema";
import { createInvestmentProjectionRepository } from "./investment-projection";

const ownerId = "owner-a";
const asOf = "2026-10-18";
const now = new Date(`${asOf}T00:00:00Z`);
afterEach(() => vi.restoreAllMocks());

function fixture(count: number) {
  const projectRows = Array.from({ length: count }, (_, index) => ({
    id: `project-${index}`, ownerId, name: `Synthetic ${String(index).padStart(3, "0")}`, notes: null,
    mode: index % 4 === 1 ? "calculator" : "portfolio", manualStartingAmountMinor: index % 4 === 1 ? 100_000 : null,
    horizonYears: 2 + index % 3, compoundingPeriodsPerYear: 12, createdAt: now, updatedAt: now,
  }));
  const links = projectRows.flatMap((project, index) => (index % 4 === 1 ? [] : ["investment-a", "investment-b", "missing"]).map((investmentAccountId, displayOrder) => ({ id: `${project.id}-${investmentAccountId}`, projectId: project.id, ownerId, investmentAccountId, displayOrder })));
  const schedules = links.map((link) => ({
    id: `schedule-${link.id}`, ownerId, projectId: link.projectId, projectAccountId: link.id,
    frequency: "monthly", baseContributionMinor: 1_000, annualIncreaseBps: 100, annualIncreaseMode: "percentage", annualIncreaseMinor: 0,
    contributionSource: link.projectId === "project-0" ? "cash_flow" : "manual",
  }));
  const rates = projectRows.flatMap((project, index) => (index % 5 === 4 ? [] : [500, 400, 300, 200]).map((rateBps, displayOrder) => ({ id: `${project.id}-rate-${displayOrder}`, ownerId, projectId: project.id, rateBps, displayOrder })));
  const overrides = schedules.map((schedule) => ({ id: `${schedule.id}-override`, ownerId, scheduleId: schedule.id, year: 2027, amountMinor: 2_000 }));
  const tables = new Map<unknown, readonly Record<string, unknown>[]>([
    [schema.investmentProjectionProjects, projectRows], [schema.investmentProjectionProjectAccounts, links],
    [schema.investmentProjectionProjectRates, rates], [schema.investmentProjectionProjectAccountSchedules, schedules],
    [schema.investmentProjectionProjectAccountScheduleOverrides, overrides],
    [schema.investmentAccounts, [
      { id: "investment-a", name: "Synthetic index fund", kind: "tfsa", currency: "CAD", isActive: true, linkedAccountId: "cash-a" },
      { id: "investment-b", name: "Synthetic archived fund", kind: "rrsp", currency: "CAD", isActive: false, linkedAccountId: null },
    ]],
    [schema.accounts, [{ id: "cash-a", name: "Synthetic destination", institution: "Synthetic bank", kind: "tfsa", currency: "CAD", isActive: true, includeInAvailableCash: false, isVisibleInCashFlow: true }]],
  ]);
  const calls: { table: unknown; params: unknown[] }[] = [];
  const dialect = new PgDialect();
  function select(selection?: Record<string, unknown>) {
    let table: unknown;
    let condition: Parameters<PgDialect["sqlToQuery"]>[0];
    const query = {
      selection,
      params: () => condition ? dialect.sqlToQuery(condition).params : [],
      from(value: unknown) { table = value; return query; }, where(value: typeof condition) { condition = value; return query; },
      orderBy() { return query; }, innerJoin() { return query; }, leftJoin() { return query; }, limit() { return query; },
      then(resolve: (rows: unknown[]) => unknown) {
        const params = query.params();
        calls.push({ table, params });
        if (table && typeof table === "object" && "__rank" in table) {
          const inner = table.__rank as { params: () => unknown[] };
          return Promise.resolve(resolve(inner.params().includes(ownerId) ? [{ investmentAccountId: "investment-a", asOf, balanceMinor: 100_000 }] : []));
        }
        if (!params.includes(ownerId)) return Promise.resolve(resolve([]));
        let rows = [...(tables.get(table) ?? [])];
        if (table === schema.investmentProjectionProjects && params.some((p) => String(p).startsWith("project-"))) rows = rows.filter((row) => params.includes(row.id));
        if ([schema.investmentProjectionProjectAccounts, schema.investmentProjectionProjectRates, schema.investmentProjectionProjectAccountSchedules].includes(table as never)) rows = rows.filter((row) => params.includes(row.projectId));
        if (table === schema.investmentProjectionProjectAccountScheduleOverrides) rows = rows.filter((row) => params.includes(row.scheduleId));
        return Promise.resolve(resolve(rows));
      },
    };
    return query;
  }
  const db = { select, with: () => ({ select }), $with: () => ({ as: (query: ReturnType<typeof select>) => ({ ...query.selection, __rank: query }) }) } as unknown as Database;
  return { db, calls };
}

describe("Investment projection summary page", () => {
  it("keeps query count constant across 1, 10 and 100 projects and reads account balances once", async () => {
    const counts = [];
    for (const count of [1, 10, 100]) {
      const { db, calls } = fixture(count);
      const page = await createInvestmentProjectionRepository(db).getSummaryPageData(ownerId, asOf);
      expect(page.projects).toHaveLength(count);
      counts.push(calls.length);
      expect(calls.filter((call) => call.table === schema.investmentAccounts)).toHaveLength(1);
      expect(calls.filter((call) => call.table === schema.investmentProjectionProjects)).toHaveLength(1);
    }
    expect(counts).toEqual([12, 12, 12]);
  });

  it("matches every full-project list field, including missing/inactive accounts, overrides, Cash Flow warnings and no-rate projects", async () => {
    const portfolio = vi.spyOn(finance, "projectInvestmentPortfolio");
    const calculator = vi.spyOn(finance, "projectInvestmentCalculator");
    const { db } = fixture(10);
    const repo = createInvestmentProjectionRepository(db);
    const full = await repo.getPageData(ownerId, asOf);
    const fullScenarioCalls = portfolio.mock.calls.length + calculator.mock.calls.length;
    portfolio.mockClear(); calculator.mockClear();
    const summary = await repo.getSummaryPageData(ownerId, asOf);
    const summaryScenarioCalls = portfolio.mock.calls.length + calculator.mock.calls.length;
    expect(summaryScenarioCalls).toBe(fullScenarioCalls / 4);
    expect(summary.projects).toEqual(full.projects.map(({ id, name, notes, createdAt, updatedAt, mode, manualStartingAmountMinor, horizonYears, baselineDate, accountCount, rateBps, startingBalanceMinor, endingBalanceMinor, warningCount, rates, accountSchedules }) => ({ id, name, notes, createdAt, updatedAt, mode, manualStartingAmountMinor, horizonYears, baselineDate, accountCount, rateBps, startingBalanceMinor, endingBalanceMinor, warningCount, rates, accountScheduleCount: accountSchedules.length })));
    expect(summary.projects[0]?.warningCount).toBeGreaterThan(0);
    for (const project of summary.projects) {
      expect(project).not.toHaveProperty("accounts");
      expect(project).not.toHaveProperty("scenarios");
      expect(project).not.toHaveProperty("annualContributionSummary");
    }
    expect(JSON.stringify(summary.projects).length).toBeLessThan(JSON.stringify(full.projects).length / 2);
    expect(JSON.stringify(summary).length).toBeLessThan(JSON.stringify(full).length);
    if (process.env.ATHENA_OPTIMIZATION_METRICS === "1") console.info(JSON.stringify({ syntheticProjects: 10, fullPageJsonBytes: Buffer.byteLength(JSON.stringify(full)), summaryPageJsonBytes: Buffer.byteLength(JSON.stringify(summary)), deferredFirstProjectJsonBytes: Buffer.byteLength(JSON.stringify(full.projects[0])), fullScenarioCalls, summaryScenarioCalls }));
  });

  it("isolates absent and foreign-owner project detail", async () => {
    const { db } = fixture(1);
    const repo = createInvestmentProjectionRepository(db);
    expect(await repo.getProject("owner-b", "project-0", asOf)).toBeNull();
    expect(await repo.getProject(ownerId, "missing-project", asOf)).toBeNull();
    expect((await repo.getProject(ownerId, "project-0", asOf))?.scenarios).toHaveLength(4);
  });
});
