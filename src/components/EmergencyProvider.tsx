"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";
import type { EmergencyStatus } from "@/app/doors/actions";
import { usePolling } from "@/lib/hooks/usePolling";

type EmergencyContextValue = {
  // True while the building-wide emergency (all doors forced open) is active.
  active: boolean;
  // Optimistic setter — the trigger flips it instantly, the poll keeps it honest.
  setActive: (v: boolean) => void;
  // Re-read the live state a beat later (GeoVision's GET_ALL_DEVICES lags the
  // DOOR_OPERATION by ~1-2s, so an instant read is stale).
  refreshSoon: () => void;
};

const EmergencyContext = createContext<EmergencyContextValue | null>(null);

const POLL_MS = 15000;
const RECHECK_MS = 2500;

// Holds the live "are all doors forced open?" state in one place so both the
// trigger (the gate drawer ⋮ menu) and the alarm signal (the header logo) stay
// in sync. Polls the controller so a hold/release done from anywhere — the app,
// the GeoVision GUI, a page refresh — is reflected.
// A GET (not the server action) so a slow door controller can't hold up the
// tab's other server actions.
async function fetchEmergencyStatus(): Promise<EmergencyStatus | null> {
  const res = await fetch("/api/doors/status", { cache: "no-store" });
  return res.ok ? ((await res.json()) as EmergencyStatus) : null;
}

export function EmergencyProvider({ children }: { children: React.ReactNode }) {
  const [active, setActive] = useState(false);

  const refreshSoon = useCallback(() => {
    setTimeout(() => {
      fetchEmergencyStatus().then(
        (r) => {
          if (r?.ok) setActive(r.active);
        },
        () => {}
      );
    }, RECHECK_MS);
  }, []);

  // Paused while the tab is hidden; re-read at once when it's shown again.
  usePolling(
    async (isActive) => {
      const r = await fetchEmergencyStatus();
      if (isActive() && r?.ok) setActive(r.active);
    },
    POLL_MS,
    { pauseWhenHidden: true }
  );

  const value = useMemo(() => ({ active, setActive, refreshSoon }), [active, refreshSoon]);

  return <EmergencyContext.Provider value={value}>{children}</EmergencyContext.Provider>;
}

export function useEmergency(): EmergencyContextValue {
  const ctx = useContext(EmergencyContext);
  if (!ctx) throw new Error("useEmergency must be used within EmergencyProvider");
  return ctx;
}
