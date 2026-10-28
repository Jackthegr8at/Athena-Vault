"use client";

import { useEffect, useRef, useState } from "react";

const loadForm = () => import("./investment-project-form");
const loadDetail = () => import("./investment-project-detail");

/** Only code modules are retained here; no financial data or cross-user state. */
export function useDeferredModule<Module>(load: () => Promise<Module>, enabled: boolean) {
  const cached = useRef<Module | null>(null);
  const flight = useRef<Promise<Module> | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ status: "loading" | "ready" | "error"; module: Module | null }>({ status: "loading", module: null });
  useEffect(() => {
    if (!enabled) return;
    if (cached.current) { setState({ status: "ready", module: cached.current }); return; }
    let cancelled = false;
    const request = flight.current ?? load();
    flight.current = request;
    setState({ status: "loading", module: null });
    void request.then((module) => {
      cached.current = module;
      if (!cancelled) setState({ status: "ready", module });
    }).catch(() => {
      if (!cancelled) setState({ status: "error", module: null });
    }).finally(() => { if (flight.current === request) flight.current = null; });
    return () => { cancelled = true; };
  }, [enabled, load, attempt]);
  return { ...state, retry: () => setAttempt((value) => value + 1) };
}

export const useProjectionFormCode = (enabled: boolean) => useDeferredModule(loadForm, enabled);
export const useProjectDetailCode = (enabled: boolean) => useDeferredModule(loadDetail, enabled);
