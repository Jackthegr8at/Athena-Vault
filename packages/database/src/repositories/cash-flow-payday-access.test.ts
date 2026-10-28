import { afterEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../client";
import { createCashFlowRepository } from "./cash-flow";

afterEach(() => vi.useRealTimers());

describe("payday check server access", () => {
  it.each([
    "recordCashFlowPaydayBalance",
    "updateCashFlowPaydayNote",
    "resetCashFlowPaydayBalance",
  ] as const)("%s allows two days early but rejects later paydays before querying", async (method) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-13T16:00:00Z"));
    const limit = vi.fn(async () => []);
    const select = vi.fn(() => ({ from: () => ({ where: () => ({ limit }) }) }));
    const tx = { select };
    const database = {
      transaction: async (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx),
    } as unknown as Database;
    const repository = createCashFlowRepository(database);
    const input = { accountId: "main", asOf: "2026-10-16", balanceMinor: 10_000, note: "Early check" };

    await expect(repository[method]("owner", input)).rejects.toThrow("Observed balances become available two days before payday.");
    expect(select).not.toHaveBeenCalled();

    // Passing the early-entry boundary must still require a real owner payday.
    await expect(repository[method]("owner", { ...input, asOf: "2026-10-15" })).rejects.toThrow("Observed balance date must match a Cash Flow payday.");
    expect(select).toHaveBeenCalledOnce();
  });
});
