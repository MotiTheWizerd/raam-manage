import { create } from "zustand";

// Object detection on at most this many camera windows at once, page-wide.
// Each one keeps a long-poll open to /api/detect-frame (and a wall tile leaves
// the shared live-video stream for it); prod is plain HTTP/1.1, so the browser
// allows 6 connections to the app — a full wall detecting would starve server
// actions, /api/motion and stream reconnects.
export const MAX_DETECT_TILES = 3;

// The windows (CameraFeed's useId) holding a slot. Client-only, starts empty.
export const useDetectSlots = create<{ holders: string[] }>(() => ({ holders: [] }));

// Take a slot for `id` (already holding counts); false = all taken.
export function claimDetectSlot(id: string): boolean {
  const { holders } = useDetectSlots.getState();
  if (holders.includes(id)) return true;
  if (holders.length >= MAX_DETECT_TILES) return false;
  useDetectSlots.setState({ holders: [...holders, id] });
  return true;
}

// Whether a window could start detection right now.
export function detectSlotFree(): boolean {
  return useDetectSlots.getState().holders.length < MAX_DETECT_TILES;
}

// Give it back (detection off, or the window unmounted). No-op if not held.
export function releaseDetectSlot(id: string): void {
  const { holders } = useDetectSlots.getState();
  if (!holders.includes(id)) return;
  useDetectSlots.setState({ holders: holders.filter((h) => h !== id) });
}
