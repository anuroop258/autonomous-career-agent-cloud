import { useEffect, useRef, useState, useCallback } from "react";
import { ApiError } from "../api/client";
import { createPollingCoordinator } from "./pollingCoordinator.mjs";

/** Single-flight polling with visibility pausing and stale-response fencing. */
export function usePolling<T>(fn: () => Promise<T>, intervalMs = 15000, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const [coordinator] = useState(() => createPollingCoordinator<T>());

  const poll = useCallback((force = false) => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return Promise.resolve();
    return coordinator.refresh({
      fetch: fnRef.current,
      success: result => { setData(result); setError(null); },
      failure: e => setError(e instanceof ApiError ? e.message : String(e)),
      settled: () => setLoading(false),
    }, { force });
  }, [coordinator]);
  const refresh = useCallback(() => poll(true), [poll]);

  useEffect(() => {
    coordinator.start();
    setData(null);
    setError(null);
    setLoading(true);
    void poll();
    const id = window.setInterval(() => void poll(), Math.max(1000, intervalMs));
    const onVisible = () => {
      if (document.visibilityState === "visible") void poll();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      coordinator.stop();
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // Callers provide the query identity through deps, not the inline fn identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coordinator, poll, intervalMs, ...deps]);

  return { data, error, loading, refresh };
}
