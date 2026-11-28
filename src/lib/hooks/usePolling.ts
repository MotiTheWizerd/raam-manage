"use client";

import { useEffect, useRef } from "react";

type Options = {
  /**
   * Stop polling while the tab is hidden and poll at once when it's shown
   * again. Leave OFF for pollers whose job is to alert (sound) in the
   * background — new car / face entry.
   */
  pauseWhenHidden?: boolean;
  /** Poll only while true (default true). */
  enabled?: boolean;
};

/**
 * Runs `poll` now and then every `intervalMs`, as a timeout chain: the next
 * call is scheduled only after the previous one settled, so a slow server
 * (SLPR / door controller at rush hour) never stacks requests. `poll` always
 * sees the latest closure — no need to memoize it.
 *
 * The callback gets an `isActive()` check: false once the component unmounted
 * (or the poller was disabled), so a late reply can be ignored.
 */
export function usePolling(
  poll: (isActive: () => boolean) => Promise<unknown> | void,
  intervalMs: number,
  { pauseWhenHidden = false, enabled = true }: Options = {}
): void {
  const pollRef = useRef(poll);
  useEffect(() => {
    pollRef.current = poll;
  });

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    let running = false;
    let timer: number | undefined;
    const isActive = () => alive;
    const hidden = () => pauseWhenHidden && document.visibilityState === "hidden";

    const run = async () => {
      timer = undefined;
      if (!alive || running || hidden()) return;
      running = true;
      try {
        await pollRef.current(isActive);
      } catch {
        /* a failed tick just waits for the next one */
      } finally {
        running = false;
      }
      if (alive && !hidden()) timer = window.setTimeout(run, intervalMs);
    };

    const onVisibility = () => {
      if (document.visibilityState !== "visible" || timer !== undefined) return;
      void run();
    };

    void run();
    if (pauseWhenHidden) document.addEventListener("visibilitychange", onVisibility);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      if (pauseWhenHidden) document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [intervalMs, pauseWhenHidden, enabled]);
}
