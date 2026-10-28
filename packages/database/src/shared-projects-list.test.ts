import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { calculateSharedProjectFinance, calculateSharedProjectFinanceSummary } from "@athena/finance-engine";
import type { Database } from "./client";
import { sharedProjectExpenses, sharedProjectParticipants, sharedProjects } from "./drizzle-schema";
import { createSharedProjectsRepository } from "./shared-projects";

const now = new Date("2026-01-01T00:00:00Z");
const project = { id: "project-a", ownerId: "owner-a", name: "Synthetic project", projectYear: 2026, ownerParticipates: true, note: null, archivedAt: null, createdAt: now, updatedAt: now };
const expense = { id: "expense-a", ownerId: project.ownerId, projectId: project.id, description: "Synthetic expense", expenseOn: "2026-01-01", quantity: 3, amountMinor: 101, note: null, createdAt: now, updatedAt: now };
const participant = { id: "participant-a", ownerId: project.ownerId, projectId: project.id, name: "Synthetic participant", paidMinor: 80, paidAt: null, createdAt: now, updatedAt: now };

function fixture(empty = false) {
  const calls: { table: unknown; params: unknown[]; aggregate: boolean }[] = [];
  const dialect = new PgDialect();
  function select(selection?: unknown) {
    let table: unknown;
    let condition: Parameters<PgDialect["sqlToQuery"]>[0];
    let aggregate = false;
    const query = {
      from(value: unknown) { table = value; return query; }, where(value: typeof condition) { condition = value; return query; },
      orderBy() { return query; }, groupBy() { aggregate = true; return query; },
      then(resolve: (rows: unknown[]) => unknown) {
        const params = dialect.sqlToQuery(condition).params;
        calls.push({ table, params, aggregate });
        if (!params.includes(project.ownerId)) return Promise.resolve(resolve([]));
        if (table === sharedProjects) return Promise.resolve(resolve(empty ? [] : [project]));
        if (table === sharedProjectExpenses) return Promise.resolve(resolve(aggregate ? [{ projectId: project.id, totalMinor: "303", valid: true }] : [expense]));
        if (table === sharedProjectParticipants) return Promise.resolve(resolve(selection ? [{ projectId: project.id, totalMinor: "80", count: "1", valid: true }] : [participant]));
        throw new Error("Unexpected synthetic table");
      },
    };
    return query;
  }
  return { db: { select } as unknown as Database, calls };
}

describe("Shared Expenses list reads", () => {
  it("keeps aggregate metadata exactly equivalent to detailed monetary summaries", async () => {
    const { db } = fixture();
    const repo = createSharedProjectsRepository(db);
    expect(await repo.listProjectMetadata(project.ownerId)).toEqual(await repo.listProjects(project.ownerId));
  });

  it("scopes child detail to selected owner project IDs and pushes year/archive filters down", async () => {
    const { db, calls } = fixture();
    await createSharedProjectsRepository(db).listProjects(project.ownerId, { projectYear: 2026, archived: false });
    expect(calls[0]?.params).toContain(2026);
    for (const call of calls.slice(1)) expect(call.params).toEqual([project.ownerId, project.id]);
    expect(calls).toHaveLength(3);
  });

  it("skips both child queries when the filter or owner yields no projects", async () => {
    const { db, calls } = fixture(true);
    expect(await createSharedProjectsRepository(db).listProjects(project.ownerId)).toEqual([]);
    expect(calls).toHaveLength(1);
    expect(await createSharedProjectsRepository(db).listProjects("owner-b")).toEqual([]);
    expect(calls).toHaveLength(2);
  });

  it("uses the same summary rules for zero/odd totals, owner participation, and collection statuses", () => {
    for (const ownerParticipates of [false, true]) for (const count of [0, 1, 2, 3]) for (const amountMinor of [1, 101, 10_001]) for (const paidMinor of [0, 1, 10_000]) {
      const participants = Array.from({ length: count }, (_, index) => ({ id: String(index), paidMinor }));
      const full = calculateSharedProjectFinance({ ownerParticipates, expenses: [{ quantity: 3, amountMinor }], participants });
      expect(calculateSharedProjectFinanceSummary({ ownerParticipates, totalExpensesMinor: 3 * amountMinor, participantCount: count, receivedFromOthersMinor: count * paidMinor })).toEqual(full.summary);
    }
    expect(() => calculateSharedProjectFinanceSummary({ ownerParticipates: true, totalExpensesMinor: Number.MAX_SAFE_INTEGER + 1, participantCount: 1, receivedFromOthersMinor: 0 })).toThrow(RangeError);
  });
});
