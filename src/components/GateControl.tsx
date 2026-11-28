"use client";

import { AnimatePresence, motion } from "framer-motion";
import {
  Cctv,
  Check,
  ChevronUp,
  DoorOpen,
  EllipsisVertical,
  Lock,
  LockOpen,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  activateEmergencyOpen,
  clearEmergencyOpen,
  holdDoorOpen,
  openDoor,
  releaseDoorHold,
  type DoorHoldResult,
} from "@/app/doors/actions";
import { getFollowScreens, hideFollowScreen, showFollowScreen } from "@/app/follow/actions";
import { openGate } from "@/app/gates/actions";
import { useEmergency } from "@/components/EmergencyProvider";
import { GateLiveView } from "@/components/GateLiveView";
import { GateSequenceView } from "@/components/gate-escort";
import { useFollowScreen, useSetFollowScreen } from "@/components/PreferencesProvider";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { cn } from "@/lib/cn";
import type { FollowScreenState, Screen } from "@/lib/follow-screen";
import { usePolling } from "@/lib/hooks/usePolling";

type Gate = { id: "upper" | "lower"; name: string; short: string };

// Mirror of src/lib/gates.ts (labels only — the real URLs live server-side).
const GATES: Gate[] = [
  { id: "upper", name: "שער עליון", short: "עליון" },
  { id: "lower", name: "שער תחתון", short: "תחתון" },
];

// Hide the "דלתות" doors menu for now (keep the code). The menu is only
// reachable through the toggle button, so the door list below stays dormant
// while this is false. Flip to true to bring it back.
const SHOW_DOORS_MENU = false;

// Mirror of src/lib/doors.ts (labels only) — the GeoVision doors other than the
// lobby, which has its own button. Names beyond "lobby" are the raw GeoVision
// labels for now; Moti will rename them to real-world doors later.
const DOORS: { id: string; name: string }[] = [
  { id: "north", name: "דלת צפונית" },
  { id: "carpark2", name: "חניון 2 ראשית" },
  { id: "parking-guests-door", name: "דלת אורחים" },
  { id: "parking-main", name: "דלת חניון ראשית" },
  { id: "parking-suppliers", name: "חניון ספקים" },
  { id: "parking-guests", name: "חניון אורחים" },
];

const BUTTON_CLASS = cn(
  "group/gate flex items-center justify-center gap-2 rounded-full px-7 py-3 whitespace-nowrap",
  "bg-linear-to-b from-red-500 to-red-700 font-semibold text-white",
  "shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_2px_8px_rgba(127,29,29,0.35)]",
  "transition-all duration-200 ease-out",
  "hover:-translate-y-0.5 hover:from-red-500 hover:to-red-600",
  "hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_26px_rgba(220,38,38,0.45)]",
  "active:translate-y-0 active:scale-[0.97]",
  "disabled:opacity-60 disabled:hover:translate-y-0"
);

// Slimmer secondary pill for the rows inside the expandable doors list.
const DOOR_ROW_CLASS = cn(
  "group/door flex w-full items-center justify-center gap-2 rounded-full px-5 py-2 text-sm whitespace-nowrap",
  "border border-zinc-200/80 bg-white/70 font-medium text-zinc-700",
  "transition-all duration-200 ease-out",
  "hover:-translate-y-0.5 hover:border-red-300 hover:text-red-700 hover:shadow-md",
  "active:translate-y-0 active:scale-[0.97]",
  "disabled:opacity-60 disabled:hover:translate-y-0",
  "dark:border-zinc-700/80 dark:bg-zinc-800/70 dark:text-zinc-200 dark:hover:text-red-300"
);

export function GateControl() {
  // Per-gate in-flight lock — blocks an accidental double-tap from double-firing.
  const [busy, setBusy] = useState<Gate["id"] | null>(null);
  // Per-door in-flight lock (door id currently opening, null = none).
  const [doorBusy, setDoorBusy] = useState<string | null>(null);
  // The camera whose live view is currently popped (null = none).
  const [liveView, setLiveView] = useState<{ camId: string; title: string } | null>(null);
  // The "escort the car" 4-shot sequence (launched by the upper button).
  const [sequenceOpen, setSequenceOpen] = useState(false);
  // The expandable list of (non-lobby) doors.
  const [doorsOpen, setDoorsOpen] = useState(false);
  // The lobby pill's ⋮ options menu (hold-open etc.).
  const [lobbyMenuOpen, setLobbyMenuOpen] = useState(false);
  // Whether the lobby door is currently latched open (drives the pulsing glow).
  const [lobbyHeld, setLobbyHeld] = useState(false);
  // In-flight lock for the hold/release toggle.
  const [holdBusy, setHoldBusy] = useState(false);
  // The global commands ⋮ menu (building-wide ops).
  const [globalMenuOpen, setGlobalMenuOpen] = useState(false);
  // Emergency "all doors open" — shared so the header logo's alarm beacon stays
  // in sync with this trigger (poll + read-lag recheck live in the provider).
  const { active: emergencyActive, setActive: setEmergencyActive, refreshSoon: recheckEmergencySoon } = useEmergency();
  // In-flight lock for the emergency open/release.
  const [emergencyBusy, setEmergencyBusy] = useState(false);
  // Confirm dialog before opening the whole building at once.
  const [confirmEmergency, setConfirmEmergency] = useState(false);
  // The follow wall on the camera computer's screen: whether it's up (and
  // where), the screen picked for it (saved), and its ⋮ screen menu.
  const [followWin, setFollowWin] = useState<FollowScreenState | null>(null);
  const [followBusy, setFollowBusy] = useState(false);
  const [followMenuOpen, setFollowMenuOpen] = useState(false);
  const [screens, setScreens] = useState<Screen[] | null>(null);
  const followScreen = useFollowScreen();
  const setFollowScreen = useSetFollowScreen();

  async function fire(gate: Gate) {
    if (busy) return;
    setBusy(gate.id);
    const result = await openGate(gate.id);
    setBusy(null);
    if (result.ok) {
      toast.success(`${gate.name} נפתח`);
      setLiveView({ camId: gate.id, title: gate.name }); // pop the gate's live view
    } else {
      toast.error(result.error ?? "פתיחת השער נכשלה");
    }
  }

  // Unlock a GeoVision door. camId pops a live view on success (the lobby door
  // has the "Outdoor Loby" cam; the others have none).
  async function fireDoor(id: string, name: string, camId?: string) {
    if (doorBusy) return;
    setDoorBusy(id);
    const result = await openDoor(id);
    setDoorBusy(null);
    if (result.ok) {
      toast.success(`${name} נפתחה`);
      if (camId) setLiveView({ camId, title: name });
    } else {
      toast.error(result.error ?? "פתיחת הדלת נכשלה");
    }
  }

  // Latch the lobby door open / release it back to normal. Mirrors the live
  // GeoVision work mode so the menu label + glow always match reality.
  async function toggleLobbyHold() {
    if (holdBusy) return;
    setHoldBusy(true);
    const result = lobbyHeld
      ? await releaseDoorHold("lobby")
      : await holdDoorOpen("lobby");
    setHoldBusy(false);
    setLobbyMenuOpen(false);
    if (result.ok) {
      setLobbyHeld(!!result.held);
      toast.success(result.held ? "דלת הלובי מוחזקת פתוחה" : "דלת הלובי שוחררה");
    } else {
      toast.error(result.error ?? "הפעולה נכשלה");
    }
  }

  // Keep the held-open indicator honest — poll the live door state so it also
  // reflects a hold set elsewhere (the GeoVision GUI) or one still active after
  // a page refresh. GETs (not server actions) so a slow door controller can't
  // hold up the tab's other actions; paused while the tab is hidden.
  usePolling(
    async (isActive) => {
      const res = await fetch("/api/doors/status?door=lobby", { cache: "no-store" });
      if (!res.ok) return;
      const r = (await res.json()) as DoorHoldResult;
      if (isActive() && r.ok) setLobbyHeld(!!r.held);
    },
    15000,
    { pauseWhenHidden: true }
  );

  // Keep the camera button honest — the wall may be opened from the other
  // lobby PC, or closed on the camera computer itself (Alt+F4).
  usePolling(
    async (isActive) => {
      const res = await fetch("/api/follow/screen", { cache: "no-store" });
      if (!res.ok) return;
      const state = (await res.json()) as FollowScreenState | null;
      // Same open/screen as before → keep the old object (no re-render).
      if (isActive() && state) {
        setFollowWin((prev) =>
          prev && prev.open === state.open && prev.screen === state.screen ? prev : state
        );
      }
    },
    15000,
    { pauseWhenHidden: true }
  );

  async function showFollow(screenId: string) {
    if (followBusy) return;
    setFollowBusy(true);
    setFollowMenuOpen(false);
    const r = await showFollowScreen(screenId);
    setFollowBusy(false);
    if (r.ok) {
      setFollowWin({ open: true, screen: screenId });
      toast.success("מעקב התנועה נפתח במסך המצלמות");
    } else {
      toast.error(r.error ?? "פתיחת המעקב נכשלה");
    }
  }

  async function hideFollow() {
    if (followBusy) return;
    setFollowBusy(true);
    setFollowMenuOpen(false);
    const r = await hideFollowScreen();
    setFollowBusy(false);
    if (r.ok) {
      setFollowWin({ open: false, screen: null });
      toast.success("מעקב התנועה נסגר");
    } else {
      toast.error(r.error ?? "סגירת המעקב נכשלה");
    }
  }

  function toggleFollowMenu() {
    setGlobalMenuOpen(false);
    setLobbyMenuOpen(false);
    setFollowMenuOpen((v) => !v);
    if (!screens) getFollowScreens().then(setScreens, () => setScreens([]));
  }

  // The camera button: close the wall if it's up, else open it on the saved
  // screen — or, before any screen was picked, offer the pick.
  function toggleFollow() {
    if (followWin?.open) void hideFollow();
    else if (followScreen) void showFollow(followScreen);
    else toggleFollowMenu();
  }

  // Emergency: open (force-unlock) every building door at once.
  async function doEmergencyOpen() {
    if (emergencyBusy) return;
    setEmergencyBusy(true);
    const r = await activateEmergencyOpen();
    setEmergencyBusy(false);
    setConfirmEmergency(false);
    setGlobalMenuOpen(false);
    if (r.ok) {
      setEmergencyActive(true);
      toast.success(`🚨 מצב חירום: כל הדלתות נפתחו (${r.okCount}/${r.total})`);
    } else if (r.okCount > 0) {
      setEmergencyActive(true);
      toast.error(`נפתחו ${r.okCount} מתוך ${r.total} דלתות — בדקו את השאר`);
    } else {
      toast.error(r.error ?? "פתיחת החירום נכשלה");
    }
    recheckEmergencySoon();
  }

  // Emergency all-clear: release the forced-open on every door (back to normal).
  async function doEmergencyClear() {
    if (emergencyBusy) return;
    setEmergencyBusy(true);
    const r = await clearEmergencyOpen();
    setEmergencyBusy(false);
    setGlobalMenuOpen(false);
    if (r.ok) {
      setEmergencyActive(false);
      toast.success(`מצב חירום בוטל — כל הדלתות חזרו לרגיל (${r.okCount}/${r.total})`);
    } else if (r.okCount > 0) {
      toast.error(`שוחררו ${r.okCount} מתוך ${r.total} דלתות — בדקו את השאר`);
    } else {
      toast.error(r.error ?? "ביטול מצב החירום נכשל");
    }
    recheckEmergencySoon();
  }

  // Global shortcut: Ctrl+Space anywhere in the app opens the lobby door (the
  // most-opened door). A deliberate modifier chord, so it doesn't clash with
  // typing a space or the games' shoot key. A ref keeps the handler pointed at
  // the latest fireDoor so its doorBusy in-flight guard stays current without
  // re-binding.
  const fireDoorRef = useRef(fireDoor);
  useEffect(() => {
    fireDoorRef.current = fireDoor;
  });
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (!e.ctrlKey) return;
      if (e.code !== "Space" && e.key !== " ") return;
      if (e.repeat) return; // ignore auto-repeat from a held key
      e.preventDefault(); // stop any default (e.g. page-scroll) on the chord
      // No camId here on purpose — the shortcut just opens the door (it's
      // right next to the desk), no live-view popup needed.
      void fireDoorRef.current("lobby", "לובי");
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Upper gate → run the full escort sequence (it fires the upper gate itself).
  // Lower gate → plain single open with a live view, as before.
  function handleGate(gate: Gate) {
    if (gate.id === "upper") {
      if (!sequenceOpen) setSequenceOpen(true);
    } else {
      fire(gate);
    }
  }

  return (
    <>
      <AnimatePresence>
        {liveView && (
          <GateLiveView
            key={liveView.camId}
            camId={liveView.camId}
            title={liveView.title}
            onClose={() => setLiveView(null)}
          />
        )}
        {sequenceOpen && (
          <GateSequenceView onClose={() => setSequenceOpen(false)} />
        )}
      </AnimatePresence>

      <ConfirmDialog
        open={confirmEmergency}
        onClose={() => setConfirmEmergency(false)}
        onConfirm={doEmergencyOpen}
        title="פתיחת חירום — כל הדלתות"
        description="פעולה זו תפתח בו-זמנית את כל דלתות הבניין ותשאיר אותן פתוחות עד לביטול ידני. להמשיך?"
        confirmLabel="כן, פתח את הכל"
        pendingLabel="פותח..."
        variant="destructive"
        pending={emergencyBusy}
      />

      <div className="fixed -bottom-7 left-1/2 z-50 -translate-x-1/2">
      {/* Peeking drawer: rests half-tucked below the edge at 50% opacity,
          glides fully into view on hover/focus. */}
      <div
        className={cn(
          "flex translate-y-[45%] flex-col items-center gap-2 px-3 pt-2 pb-3",
          "rounded-t-3xl border border-b-0 border-zinc-200/80 bg-white/80 opacity-50 shadow-2xl backdrop-blur-md",
          "transition-all duration-300 ease-out",
          // The wrapper sits at -bottom-7 (28px below the edge) so the drawer
          // hides less of the page at rest; lift by that same 7 on hover/focus
          // so it still glides FULLY into view.
          "hover:-translate-y-7 hover:opacity-100",
          "focus-within:-translate-y-7 focus-within:opacity-100",
          "dark:border-zinc-800/80 dark:bg-zinc-900/80"
        )}
      >
        {/* grip handle — signals the drawer pulls up */}
        <div className="h-1.5 w-10 rounded-full bg-zinc-300 dark:bg-zinc-700" />

        {/* Expandable list of the other building doors (GeoVision). */}
        <AnimatePresence initial={false}>
          {doorsOpen && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="flex w-full flex-col gap-1.5 overflow-hidden"
            >
              {DOORS.map((door) => (
                <button
                  key={door.id}
                  type="button"
                  onClick={() => fireDoor(door.id, door.name)}
                  disabled={doorBusy === door.id}
                  className={DOOR_ROW_CLASS}
                >
                  <DoorOpen className="size-4 transition-transform duration-200 ease-out group-hover/door:scale-110" />
                  {door.name}
                </button>
              ))}
            </motion.div>
          )}
        </AnimatePresence>

        <div className="flex flex-row gap-2">
          {/* Global commands ⋮ — building-wide ops (emergency open-all). First
              DOM child so under RTL it sits at the drawer's RIGHT edge. The
              active-emergency signal now lives on the header logo (siren beacon),
              not here. */}
          <div className="relative flex items-center">
            <button
              type="button"
              onClick={() => {
                setLobbyMenuOpen(false);
                setFollowMenuOpen(false);
                setGlobalMenuOpen((v) => !v);
              }}
              aria-haspopup="menu"
              aria-expanded={globalMenuOpen}
              aria-label="פקודות גלובליות"
              className={cn(
                "relative flex size-9 items-center justify-center rounded-full",
                "bg-linear-to-b from-red-500 to-red-700 text-white",
                "shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_2px_8px_rgba(127,29,29,0.35)]",
                "transition-all duration-200 ease-out hover:-translate-y-0.5 hover:from-red-500 hover:to-red-600",
                "active:translate-y-0 active:scale-[0.97]"
              )}
            >
              <EllipsisVertical className="size-5" />
            </button>

            {/* upward popup — global commands */}
            <AnimatePresence>
              {globalMenuOpen && (
                <>
                  <button
                    type="button"
                    aria-hidden
                    tabIndex={-1}
                    onClick={() => setGlobalMenuOpen(false)}
                    className="fixed inset-0 z-40 cursor-default"
                  />
                  <motion.div
                    role="menu"
                    initial={{ opacity: 0, y: 6, scale: 0.96 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 6, scale: 0.96 }}
                    transition={{ duration: 0.15, ease: "easeOut" }}
                    className={cn(
                      "absolute right-0 bottom-full z-50 mb-2 min-w-64 overflow-hidden rounded-2xl p-1.5",
                      "border border-zinc-200/80 bg-white/95 shadow-2xl backdrop-blur-md",
                      "dark:border-zinc-700/80 dark:bg-zinc-900/95"
                    )}
                  >
                    <p className="px-3 pt-1.5 pb-1 text-xs font-medium text-zinc-400 dark:text-zinc-500">
                      פקודות גלובליות
                    </p>
                    {emergencyActive ? (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={doEmergencyClear}
                        disabled={emergencyBusy}
                        className={cn(
                          "flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium",
                          "text-emerald-700 transition-colors duration-150 hover:bg-emerald-50 disabled:opacity-60",
                          "dark:text-emerald-300 dark:hover:bg-emerald-950/40"
                        )}
                      >
                        <ShieldCheck className="size-4 shrink-0" />
                        סיום מצב חירום — שחרר את כל הדלתות
                      </button>
                    ) : (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setGlobalMenuOpen(false);
                          setConfirmEmergency(true);
                        }}
                        disabled={emergencyBusy}
                        className={cn(
                          "flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-semibold",
                          "text-red-700 transition-colors duration-150 hover:bg-red-50 disabled:opacity-60",
                          "dark:text-red-300 dark:hover:bg-red-950/40"
                        )}
                      >
                        <ShieldAlert className="size-4 shrink-0" />
                        חירום — פתח את כל הדלתות
                      </button>
                    )}
                  </motion.div>
                </>
              )}
            </AnimatePresence>
          </div>

          {GATES.map((gate) => (
            <button
              key={gate.id}
              type="button"
              onClick={() => handleGate(gate)}
              disabled={busy === gate.id || (gate.id === "upper" && sequenceOpen)}
              className={BUTTON_CLASS}
            >
              <DoorOpen className="size-5 transition-transform duration-200 ease-out group-hover/gate:scale-110" />
              {gate.short}
            </button>
          ))}

          {/* Lobby — split pill: the wide part does a momentary open (+ pops the
              "Outdoor Loby" live view); the ⋮ cap opens the options menu
              (hold-open). The ⋮ is the FIRST child so under RTL it sits on the
              right cap. A pulsing red halo marks the door as latched open. */}
          <div className="relative">
            {lobbyHeld && (
              <motion.span
                aria-hidden
                className="pointer-events-none absolute -inset-1 rounded-full ring-2 ring-red-400 shadow-[0_0_18px_5px_rgba(248,113,113,0.85)]"
                animate={{ opacity: [0.2, 1, 0.2] }}
                transition={{ duration: 1.5, repeat: Infinity, ease: "easeInOut" }}
              />
            )}

            <div
              className={cn(
                "group/gate relative inline-flex items-stretch overflow-hidden rounded-full whitespace-nowrap",
                "bg-linear-to-b from-red-500 to-red-700 font-semibold text-white",
                "shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_2px_8px_rgba(127,29,29,0.35)]",
                "transition-all duration-200 ease-out",
                "hover:-translate-y-0.5 hover:from-red-500 hover:to-red-600",
                "hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_10px_26px_rgba(220,38,38,0.45)]"
              )}
            >
              {/* ⋮ options (right cap under RTL) */}
              <button
                type="button"
                onClick={() => {
                  setGlobalMenuOpen(false);
                  setFollowMenuOpen(false);
                  setLobbyMenuOpen((v) => !v);
                }}
                aria-haspopup="menu"
                aria-expanded={lobbyMenuOpen}
                aria-label="אפשרויות דלת הלובי"
                className="flex items-center justify-center px-3 transition-colors duration-200 ease-out hover:bg-white/10"
              >
                <EllipsisVertical className="size-5" />
              </button>

              <span aria-hidden className="my-2 w-px self-stretch bg-white/30" />

              {/* main: momentary open */}
              <button
                type="button"
                onClick={() => fireDoor("lobby", "לובי", "lobby")}
                disabled={doorBusy === "lobby"}
                className="flex items-center justify-center gap-2 px-6 py-3 transition-colors duration-200 ease-out hover:bg-white/10 disabled:opacity-60"
                title="פתיחה מהירה: Ctrl + רווח"
              >
                <DoorOpen className="size-5 transition-transform duration-200 ease-out group-hover/gate:scale-110" />
                לובי
              </button>
            </div>

            {/* options menu — opens upward over the drawer */}
            <AnimatePresence>
              {lobbyMenuOpen && (
                <>
                  <button
                    type="button"
                    aria-hidden
                    tabIndex={-1}
                    onClick={() => setLobbyMenuOpen(false)}
                    className="fixed inset-0 z-40 cursor-default"
                  />
                  <motion.div
                    role="menu"
                    initial={{ opacity: 0, y: 6, scale: 0.96 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 6, scale: 0.96 }}
                    transition={{ duration: 0.15, ease: "easeOut" }}
                    className={cn(
                      "absolute right-0 bottom-full z-50 mb-2 min-w-56 overflow-hidden rounded-2xl p-1.5",
                      "border border-zinc-200/80 bg-white/95 shadow-2xl backdrop-blur-md",
                      "dark:border-zinc-700/80 dark:bg-zinc-900/95"
                    )}
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={toggleLobbyHold}
                      disabled={holdBusy}
                      className={cn(
                        "flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium",
                        "transition-colors duration-150 disabled:opacity-60",
                        lobbyHeld
                          ? "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
                          : "text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950/40"
                      )}
                    >
                      {lobbyHeld ? (
                        <Lock className="size-4 shrink-0" />
                      ) : (
                        <LockOpen className="size-4 shrink-0" />
                      )}
                      {lobbyHeld ? "שחרר דלת (חזרה לרגיל)" : "החזק דלת פתוחה"}
                    </button>
                  </motion.div>
                </>
              )}
            </AnimatePresence>
          </div>

          {/* Follow wall on the camera computer's screen — a dark split pill
              (not a door): the camera opens/closes the wall full screen on the
              saved screen, the ⋮ cap (right under RTL) picks the screen. A
              pulsing red dot = the wall is up. */}
          <div className="relative">
            <div
              className={cn(
                "relative inline-flex h-full items-stretch overflow-hidden rounded-full",
                "bg-linear-to-b from-zinc-600 to-zinc-800 text-white",
                "shadow-[inset_0_1px_0_rgba(255,255,255,0.2),0_2px_8px_rgba(0,0,0,0.3)]",
                "transition-all duration-200 ease-out",
                "hover:-translate-y-0.5 hover:from-zinc-500 hover:to-zinc-700"
              )}
            >
              <button
                type="button"
                onClick={toggleFollowMenu}
                aria-haspopup="menu"
                aria-expanded={followMenuOpen}
                aria-label="בחירת מסך למעקב התנועה"
                className="flex items-center justify-center px-2.5 transition-colors duration-200 ease-out hover:bg-white/10"
              >
                <EllipsisVertical className="size-5" />
              </button>

              <span aria-hidden className="my-2 w-px self-stretch bg-white/30" />

              <button
                type="button"
                onClick={toggleFollow}
                disabled={followBusy}
                aria-pressed={!!followWin?.open}
                aria-label="מעקב תנועה במסך המצלמות"
                title={
                  followWin?.open
                    ? "סגור את מעקב התנועה במסך המצלמות"
                    : "פתח מעקב תנועה במסך המצלמות"
                }
                className="relative flex items-center justify-center px-4 py-3 transition-colors duration-200 ease-out hover:bg-white/10 disabled:opacity-60"
              >
                <Cctv className={cn("size-5", followBusy && "animate-pulse")} />
                {followWin?.open && (
                  <span
                    aria-hidden
                    className="absolute top-2 left-2.5 size-2 animate-pulse rounded-full bg-red-500 ring-2 ring-zinc-700"
                  />
                )}
              </button>
            </div>

            {/* screen menu — opens upward over the drawer */}
            <AnimatePresence>
              {followMenuOpen && (
                <>
                  <button
                    type="button"
                    aria-hidden
                    tabIndex={-1}
                    onClick={() => setFollowMenuOpen(false)}
                    className="fixed inset-0 z-40 cursor-default"
                  />
                  <motion.div
                    role="menu"
                    initial={{ opacity: 0, y: 6, scale: 0.96 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 6, scale: 0.96 }}
                    transition={{ duration: 0.15, ease: "easeOut" }}
                    className={cn(
                      "absolute left-0 bottom-full z-50 mb-2 min-w-60 overflow-hidden rounded-2xl p-1.5",
                      "border border-zinc-200/80 bg-white/95 shadow-2xl backdrop-blur-md",
                      "dark:border-zinc-700/80 dark:bg-zinc-900/95"
                    )}
                  >
                    <p className="px-3 pt-1.5 pb-1 text-xs font-medium text-zinc-400 dark:text-zinc-500">
                      מעקב תנועה — באיזה מסך מצלמות
                    </p>
                    {screens === null ? (
                      <p className="px-3 py-2.5 text-sm text-zinc-500">טוען מסכים…</p>
                    ) : screens.length === 0 ? (
                      <p className="px-3 py-2.5 text-sm text-zinc-500">לא נמצאו מסכים</p>
                    ) : (
                      screens.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={followScreen === s.id}
                          onClick={() => {
                            setFollowScreen(s.id);
                            void showFollow(s.id);
                          }}
                          disabled={followBusy}
                          className={cn(
                            "flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium",
                            "text-zinc-700 transition-colors duration-150 hover:bg-zinc-100 disabled:opacity-60",
                            "dark:text-zinc-200 dark:hover:bg-zinc-800"
                          )}
                        >
                          <Check
                            className={cn(
                              "size-4 shrink-0 text-emerald-600 dark:text-emerald-400",
                              followScreen !== s.id && "invisible"
                            )}
                          />
                          {s.label}
                          {followWin?.open && followWin.screen === s.id && (
                            <span className="ms-auto text-xs font-semibold text-red-600 dark:text-red-400">
                              פתוח
                            </span>
                          )}
                        </button>
                      ))
                    )}
                    {followWin?.open && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={hideFollow}
                        disabled={followBusy}
                        className={cn(
                          "flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium",
                          "text-red-700 transition-colors duration-150 hover:bg-red-50 disabled:opacity-60",
                          "dark:text-red-300 dark:hover:bg-red-950/40"
                        )}
                      >
                        <X className="size-4 shrink-0" />
                        סגור את המעקב
                      </button>
                    )}
                  </motion.div>
                </>
              )}
            </AnimatePresence>
          </div>

          {/* Toggle the rest of the building doors. Hidden for now via
              SHOW_DOORS_MENU (code kept). */}
          {SHOW_DOORS_MENU && (
            <button
              type="button"
              onClick={() => setDoorsOpen((v) => !v)}
              aria-expanded={doorsOpen}
              className={cn(BUTTON_CLASS, "px-5")}
            >
              <ChevronUp
                className={cn(
                  "size-5 transition-transform duration-200 ease-out",
                  doorsOpen && "rotate-180"
                )}
              />
              דלתות
            </button>
          )}
        </div>
      </div>
    </div>
    </>
  );
}
