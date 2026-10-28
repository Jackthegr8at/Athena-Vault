// @vitest-environment jsdom

import React, { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { changeInput, click, createDomTestRoot } from "../../test/dom";
import type { InvestmentProjectionPageData, InvestmentProjectionProjectView, InvestmentProjectionSummaryPageData } from "@athena/database";

const mocks = vi.hoisted(() => ({
  createInvestmentProjectionAction: vi.fn(async () => ({ ok: false, message: "", fieldErrors: {} })),
  deleteInvestmentProjectionAction: vi.fn(async () => ({ ok: false, message: "", fieldErrors: {} })),
  updateInvestmentCashFlowAccountLinkAction: vi.fn(async () => ({ ok: false, message: "", fieldErrors: {} })),
  updateInvestmentProjectionAction: vi.fn(async () => ({ ok: false, message: "", fieldErrors: {} })),
  refresh: vi.fn(),
}));

vi.mock("./actions", () => ({
  createInvestmentProjectionAction: mocks.createInvestmentProjectionAction,
  deleteInvestmentProjectionAction: mocks.deleteInvestmentProjectionAction,
  updateInvestmentCashFlowAccountLinkAction: mocks.updateInvestmentCashFlowAccountLinkAction,
  updateInvestmentProjectionAction: mocks.updateInvestmentProjectionAction,
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));

import { InvestmentProjectManager } from "./investment-project-manager";

const projectId = "00000000-0000-4000-8000-000000000101";

function project(name: string, endingBalanceMinor: number): InvestmentProjectionProjectView {
  return {
    id: projectId,
    name,
    notes: null,
    createdAt: new Date("2026-09-01T00:00:00Z"),
    updatedAt: new Date("2026-09-08T00:00:00Z"),
    mode: "calculator",
    manualStartingAmountMinor: 100_000,
    horizonYears: 10,
    baselineDate: "2026-09-08",
    accountCount: 0,
    rateBps: 500,
    startingBalanceMinor: 100_000,
    endingBalanceMinor,
    warningCount: 0,
    compoundingPeriodsPerYear: 12,
    accounts: [],
    accountSchedules: [],
    rates: [{ id: "rate-1", rateBps: 500, displayOrder: 0 }],
    annualContributionSummary: [],
    scenarios: [{
      rateBps: 500,
      points: [
        { year: 0, calendarYear: 2026, balanceMinor: 100_000, contributionsMinor: 0, growthMinor: 0 },
        { year: 10, calendarYear: 2036, balanceMinor: endingBalanceMinor, contributionsMinor: 0, growthMinor: endingBalanceMinor - 100_000 },
      ],
    }],
    warnings: [],
  };
}

function pageData(projects: readonly InvestmentProjectionProjectView[]): InvestmentProjectionPageData {
  return { asOf: "2026-09-08", availableAccounts: [], cashFlowAccounts: [], projects };
}

const dom = createDomTestRoot();

function summaryData(value = project("Synthetic outlook", 162_889)): InvestmentProjectionSummaryPageData {
  const { accounts: _accounts, accountSchedules, scenarios: _scenarios, annualContributionSummary: _annual, warnings: _warnings, compoundingPeriodsPerYear: _compounding, ...summary } = value;
  return { asOf: "2026-09-08", availableAccounts: [], cashFlowAccounts: [], projects: [{ ...summary, accountScheduleCount: accountSchedules.length }] };
}

function deferredResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((done) => { resolve = done; });
  return { promise, resolve };
}

describe("InvestmentProjectManager deferred details", () => {
  beforeEach(() => { vi.stubGlobal("fetch", vi.fn()); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("omits initial details and deduplicates first-open requests, then displays the returned projection", async () => {
    const response = deferredResponse();
    const fetchMock = vi.mocked(fetch).mockReturnValue(response.promise);
    const data = summaryData();
    await dom.render(<InvestmentProjectManager {...data} />);
    expect(fetchMock).not.toHaveBeenCalled();
    await click(dom.get<HTMLButtonElement>(".investment-table-link"));
    await act(async () => { await import("./investment-project-detail"); });
    expect(dom.container.textContent).toContain("Loading project details");
    await dom.render(<InvestmentProjectManager {...data} />);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`/api/investments/projects/${projectId}?asOf=2026-09-08`);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ cache: "no-store" });
    await act(async () => { response.resolve(Response.json({ data: project("Synthetic outlook", 162_889) })); });
    expect(dom.get<HTMLElement>("[role='dialog']").textContent).toContain("$1,628.89");
  });

  it("offers retry for failed details without losing the modal", async () => {
    const fetchMock = vi.mocked(fetch).mockResolvedValueOnce(new Response("", { status: 500 })).mockResolvedValueOnce(Response.json({ data: project("Synthetic outlook", 162_889) }));
    await dom.render(<InvestmentProjectManager {...summaryData()} />);
    await click(dom.get<HTMLButtonElement>(".investment-table-link"));
    expect(dom.get<HTMLElement>("[role='alert']").textContent).toContain("Project details are unavailable");
    const retry = [...dom.container.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Retry")!;
    await click(retry);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(dom.get<HTMLElement>("[role='dialog']").textContent).toContain("$1,628.89");
  });

  it("invalidates on refreshed props and rejects stale responses even if the server ignores abort", async () => {
    const oldResponse = deferredResponse();
    const freshResponse = deferredResponse();
    const fetchMock = vi.mocked(fetch).mockReturnValueOnce(oldResponse.promise).mockReturnValueOnce(freshResponse.promise);
    await dom.render(<InvestmentProjectManager {...summaryData()} />);
    await click(dom.get<HTMLButtonElement>(".investment-table-link"));
    const oldSignal = fetchMock.mock.calls[0]?.[1]?.signal;
    await dom.render(<InvestmentProjectManager {...summaryData(project("Refreshed synthetic outlook", 250_000))} />);
    expect(oldSignal?.aborted).toBe(true);
    await act(async () => { oldResponse.resolve(Response.json({ data: project("Stale synthetic outlook", 100) })); });
    expect(dom.get<HTMLElement>("[role='dialog']").textContent).not.toContain("Stale synthetic outlook");
    await act(async () => { freshResponse.resolve(Response.json({ data: project("Refreshed synthetic outlook", 250_000) })); });
    expect(dom.get<HTMLElement>("[role='dialog']").textContent).toContain("$2,500.00");
  });

  it("aborts on close and unmount without reopening a closed dialog", async () => {
    const response = deferredResponse();
    const fetchMock = vi.mocked(fetch).mockReturnValueOnce(response.promise).mockReturnValue(new Promise<Response>(() => {}));
    await dom.render(<InvestmentProjectManager {...summaryData()} />);
    await click(dom.get<HTMLButtonElement>(".investment-table-link"));
    await click(dom.get<HTMLButtonElement>(".investment-close-button"));
    expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    await act(async () => { response.resolve(Response.json({ data: project("Late synthetic outlook", 1) })); });
    expect(dom.container.querySelector("[role='dialog']")).toBeNull();
    await click(dom.get<HTMLButtonElement>(".investment-table-link"));
    await dom.render(null);
    expect(fetchMock.mock.calls.at(-1)?.[1]?.signal?.aborted).toBe(true);
  });

  it("rejects mismatched project responses rather than displaying another project's data", async () => {
    vi.mocked(fetch).mockResolvedValue(Response.json({ data: { ...project("Wrong synthetic project", 100), id: "foreign-project" } }));
    await dom.render(<InvestmentProjectManager {...summaryData()} />);
    await click(dom.get<HTMLButtonElement>(".investment-table-link"));
    expect(dom.get<HTMLElement>("[role='alert']").textContent).toContain("Project details are unavailable");
  });

  it("keeps unsaved edit input mounted during a page-data refresh and supports detail/edit transitions", async () => {
    const refreshed = deferredResponse();
    const data = summaryData();
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ data: project("Synthetic outlook", 162_889) })).mockReturnValueOnce(refreshed.promise);
    await dom.render(<InvestmentProjectManager {...data} />);
    await click(dom.get<HTMLButtonElement>(".investment-table-link"));
    await act(async () => { await import("./investment-project-detail"); });
    const edit = [...dom.get<HTMLElement>("[role='dialog']").querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Edit")!;
    await click(edit);
    await act(async () => { await import("./investment-project-form"); });
    const name = dom.get<HTMLInputElement>('input[name="name"]');
    await changeInput(name, "Unsaved synthetic plan");
    await dom.render(<InvestmentProjectManager {...summaryData(project("Updated source plan", 250_000))} />);
    expect(dom.get<HTMLInputElement>('input[name="name"]')).toBe(name);
    expect(name.value).toBe("Unsaved synthetic plan");
    await act(async () => { refreshed.resolve(Response.json({ data: project("Updated source plan", 250_000) })); });
    expect(dom.get<HTMLInputElement>('input[name="name"]')).toBe(name);
    expect(name.value).toBe("Unsaved synthetic plan");
  });

  it("keeps loading dialogs keyboard-dismissible and restores the original trigger", async () => {
    vi.mocked(fetch).mockReturnValue(new Promise<Response>(() => {}));
    await dom.render(<InvestmentProjectManager {...summaryData()} />);
    const trigger = dom.get<HTMLButtonElement>(".investment-table-link");
    trigger.focus();
    await click(trigger);
    const dialog = dom.get<HTMLElement>("[role='dialog']");
    // Native <dialog> turns Escape into a cancel event; jsdom does not synthesize it.
    await act(async () => { dialog.dispatchEvent(new Event("cancel", { cancelable: true })); });
    expect(dom.container.querySelector("[role='dialog']")).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
  });
});

describe("InvestmentProjectManager modal freshness", () => {
  it("renders revalidated project props in an already-open detail modal", async () => {
    await dom.render(<InvestmentProjectManager {...pageData([project("Retirement outlook", 162_889)])} />);

    await click(dom.get<HTMLButtonElement>(".investment-project-table .investment-table-link"));
    await act(async () => { await import("./investment-project-detail"); });

    const dialog = dom.get<HTMLElement>("[role='dialog']");
    expect(dialog.textContent).toContain("Retirement outlook");
    expect(dialog.textContent).toContain("$1,628.89");

    await dom.render(<InvestmentProjectManager {...pageData([project("Cottage fund", 250_000)])} />);

    const refreshed = dom.get<HTMLElement>("[role='dialog']");
    expect(refreshed.textContent).toContain("Cottage fund");
    expect(refreshed.textContent).toContain("$2,500.00");
    expect(refreshed.textContent).not.toContain("Retirement outlook");
    expect(refreshed.textContent).not.toContain("$1,628.89");
  });

  it("closes the detail modal when the project disappears from props", async () => {
    await dom.render(<InvestmentProjectManager {...pageData([project("Retirement outlook", 162_889)])} />);

    await click(dom.get<HTMLButtonElement>(".investment-project-table .investment-table-link"));
    expect(dom.container.querySelector("[role='dialog']")).not.toBeNull();

    await dom.render(<InvestmentProjectManager {...pageData([])} />);

    expect(dom.container.querySelector("[role='dialog']")).toBeNull();
    await dom.render(<InvestmentProjectManager {...pageData([project("Retirement outlook", 162_889)])} />);
    expect(dom.container.querySelector("[role='dialog']")).toBeNull();
  });
});
