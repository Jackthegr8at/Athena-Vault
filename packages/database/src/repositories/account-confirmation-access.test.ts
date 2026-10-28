import { afterEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../client";
import { assertAccountTimelineStatusAllowed } from "./shared";

afterEach(() => vi.useRealTimers());

describe("Accounts confirmation window", () => {
  it.each([
    ["2026-10-11", "2026-10-14", true, false],
    ["2026-10-12", "2026-10-14", true, true],
    ["2026-10-13", "2026-10-14", true, true],
    ["2026-10-14", "2026-10-14", true, true],
    ["2026-10-15", "2026-10-14", true, true],
    ["2026-10-13", "2026-10-14", false, false],
    ["2026-10-13", "2026-10-16", true, false],
  ] as const)("on %s confirms %s with owner payday %s: %s", async (today, asOf, ownerPaydayExists, allowed) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(`${today}T16:00:00Z`));
    const db = {
      select: () => ({ from: () => ({ where: () => ({
        orderBy: async () => [{ payDate: "2026-09-30" }, ...(ownerPaydayExists ? [{ payDate: "2026-10-14" }] : [])],
        limit: async () => ownerPaydayExists ? [{ id: "payday" }] : [],
      }) }) }),
    } as unknown as Database;
    if (allowed) await expect(assertAccountTimelineStatusAllowed(db, "owner", asOf, "actual")).resolves.toBeUndefined();
    else await expect(assertAccountTimelineStatusAllowed(db, "owner", asOf, "actual")).rejects.toThrow("Future pay periods must remain Projected.");
    await expect(assertAccountTimelineStatusAllowed(db, "owner", asOf, "planned")).resolves.toBeUndefined();
  });
});
