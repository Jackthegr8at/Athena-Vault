import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  goals: vi.fn(), plans: vi.fn(async () => []), destinations: vi.fn(async () => []), sources: vi.fn(async () => []),
  onboarding: vi.fn(async () => ({ nextStepId: "account" })), isDemo: false,
}));
vi.mock("@athena/database", () => ({
  createGoalRepository: () => ({ listByOwner: mocks.goals }),
  createGoalPlanRepository: () => ({ listByOwner: mocks.plans, listEligibleDestinationAccounts: mocks.destinations, listEligibleSourceAccounts: mocks.sources }),
  toTorontoDateIso: () => "2026-10-18",
}));
vi.mock("../../lib/server/owner-database", () => ({
  withAuthenticatedPageDatabase: async (run: (db: unknown, user: unknown) => unknown) => run({}, { owner: { id: "synthetic-owner", isDemo: mocks.isDemo } }),
}));
vi.mock("../../lib/server/onboarding", () => ({ getOnboardingSnapshot: mocks.onboarding }));
vi.mock("./goal-previews", () => ({ computeGoalPlanPreviews: () => [] }));
vi.mock("../components/module-page", () => ({ ModulePage: () => null }));
vi.mock("../components/module-first-use-card", () => ({ ModuleFirstUseCard: () => null }));
vi.mock("./goals-manager", () => ({ GoalsManager: () => null }));
import GoalsPage from "./page";

describe("Goals page conditional onboarding", () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.isDemo = false; mocks.goals.mockResolvedValue([]); });
  it.each([false, true])("does not read onboarding for populated pages (demo=%s)", async (demo) => {
    mocks.isDemo = demo;
    const goals = [{ id: "synthetic-goal", status: "active" }];
    mocks.goals.mockResolvedValue(goals);
    const page = await GoalsPage();
    expect(mocks.onboarding).not.toHaveBeenCalled();
    expect(page.props.children.props).toMatchObject({ goals, readOnly: demo, todayIso: "2026-10-18" });
  });
  it("keeps the normal empty owner's editable manager without onboarding", async () => {
    const page = await GoalsPage();
    expect(mocks.onboarding).not.toHaveBeenCalled();
    expect(page.props.children.props).toMatchObject({ goals: [], readOnly: false });
  });
  it("reads onboarding only for the empty demo fallback and retains its action", async () => {
    mocks.isDemo = true;
    const page = await GoalsPage();
    expect(mocks.onboarding).toHaveBeenCalledExactlyOnceWith({}, "synthetic-owner");
    expect(page.props.children.props).toMatchObject({ actionHref: "/accounts", actionLabel: "Add account" });
  });
});
