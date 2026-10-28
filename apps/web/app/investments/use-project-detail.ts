"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { InvestmentProjectionListItemView, InvestmentProjectionProjectView } from "@athena/database";

function isDetail(value: unknown, id: string): value is InvestmentProjectionProjectView {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<InvestmentProjectionProjectView>;
  return row.id === id && Array.isArray(row.scenarios) && Array.isArray(row.accounts) && Array.isArray(row.rates)
    && Array.isArray(row.accountSchedules) && Array.isArray(row.annualContributionSummary) && Array.isArray(row.warnings);
}

type DetailState = {
  readonly scope: readonly InvestmentProjectionListItemView[];
  readonly asOf: string;
  readonly id: string;
  readonly status: "loading" | "ready" | "error";
  readonly data?: InvestmentProjectionProjectView;
};

export function useProjectDetail(projects: readonly InvestmentProjectionListItemView[], asOf: string, id: string | null) {
  const legacy = id ? projects.find((project) => project.id === id && isDetail(project, id)) as InvestmentProjectionProjectView | undefined : undefined;
  const [state, setState] = useState<DetailState | null>(null);
  const cached = useRef<DetailState | null>(null);
  const flight = useRef<{ readonly scope: typeof projects; readonly asOf: string; readonly id: string; readonly controller: AbortController } | null>(null);
  const current = state?.scope === projects && state.asOf === asOf && state.id === id ? state : null;
  const load = useCallback(() => {
    if (!id || legacy) return;
    if (cached.current?.scope === projects && cached.current.asOf === asOf && cached.current.id === id && cached.current.status === "ready") { setState(cached.current); return; }
    if (flight.current?.scope === projects && flight.current.asOf === asOf && flight.current.id === id) return;
    flight.current?.controller.abort();
    const request = { scope: projects, asOf, id, controller: new AbortController() };
    flight.current = request;
    setState({ scope: projects, asOf, id, status: "loading" });
    void fetch(`/api/investments/projects/${encodeURIComponent(id)}?asOf=${encodeURIComponent(asOf)}`, { cache: "no-store", signal: request.controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Project unavailable");
        const body: unknown = await response.json();
        const data = body && typeof body === "object" && "data" in body ? body.data : null;
        if (!isDetail(data, id)) throw new Error("Invalid project details");
        if (!request.controller.signal.aborted && flight.current === request) {
          cached.current = { scope: projects, asOf, id, status: "ready", data };
          setState(cached.current);
        }
      }).catch(() => {
        if (!request.controller.signal.aborted && flight.current === request) setState({ scope: projects, asOf, id, status: "error" });
      }).finally(() => { if (flight.current === request) flight.current = null; });
  }, [projects, asOf, id, legacy]);
  useEffect(() => {
    load();
    return () => { flight.current?.controller.abort(); flight.current = null; };
  }, [load]);
  return { data: legacy ?? current?.data, status: legacy ? "ready" as const : current?.status ?? "idle", retry: load };
}
