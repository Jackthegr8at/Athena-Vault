import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), getProject: vi.fn(), UnauthenticatedError: class extends Error {} }));
vi.mock("@athena/database", () => ({ createInvestmentProjectionRepository: () => ({ getProject: mocks.getProject }), toTorontoDateIso: () => "2026-10-18" }));
vi.mock("../../../../../lib/server/owner-database", () => ({ withAuthenticatedDatabase: mocks.auth }));
vi.mock("../../../../../lib/server/auth-session", () => ({ UnauthenticatedError: mocks.UnauthenticatedError }));
import { GET } from "./route";
const id = "00000000-0000-4000-8000-000000000101";
const context = { params: Promise.resolve({ id }) };
beforeEach(() => {
  vi.clearAllMocks(); mocks.getProject.mockResolvedValue({ id });
  mocks.auth.mockImplementation((run, options) => { expect(options).toEqual({ requireTwoFactor: true }); return run({}, { owner: { id: "owner-a" } }); });
});
it("keeps owner scope, page evaluation date and private no-store headers", async () => {
  const response = await GET(new Request(`https://example.invalid/api/investments/projects/${id}?asOf=2026-10-01&ownerId=foreign`), context);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(mocks.getProject).toHaveBeenCalledExactlyOnceWith("owner-a", id, "2026-10-01");
});
it("rejects invalid IDs and dates before querying", async () => {
  for (const [projectId, asOf] of [["bad", "2026-10-18"], [id, "2026-02-30"], [id, "2026-1-1"]]) {
    expect((await GET(new Request(`https://example.invalid/api/investments/projects/${projectId}?asOf=${asOf}`), { params: Promise.resolve({ id: projectId! }) })).status).toBe(400);
  }
  expect(mocks.auth).not.toHaveBeenCalled();
});
it("returns the same generic 404 for absent and foreign-owner projects", async () => {
  mocks.getProject.mockResolvedValue(null);
  const response = await GET(new Request(`https://example.invalid/api/investments/projects/${id}`), context);
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ error: "Project not found." });
  expect(response.headers.get("cache-control")).toBe("private, no-store");
});
it("keeps signed-out, MFA and internal failures generic and uncacheable", async () => {
  for (const [error, status] of [[new mocks.UnauthenticatedError(), 401], [{ digest: "NEXT_REDIRECT;replace;/settings;307;" }, 403], [new Error("internal synthetic record"), 500]] as const) {
    mocks.auth.mockRejectedValueOnce(error);
    const response = await GET(new Request(`https://example.invalid/api/investments/projects/${id}`), context);
    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.text()).not.toContain("internal synthetic record");
  }
});
