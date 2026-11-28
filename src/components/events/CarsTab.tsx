"use client";

import {
  Building2,
  ChevronLeft,
  ChevronRight,
  ImageIcon,
  Images,
  Loader2,
  Phone,
  RefreshCw,
  Search,
  UserRound,
  UserRoundPlus,
  X,
} from "lucide-react";
import NextImage from "next/image";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getCarPassageImages,
  lookupPlate,
  type CarBuilding,
  type CarPassageImage,
  type LatestCarEvent,
  type PlateLookupResult,
  type SlprCarEventRow,
} from "@/app/events/cars-actions";
import { Button } from "@/components/ui/Button";
import { Gallery } from "@/components/ui/Gallery";
import { Input } from "@/components/ui/Input";
import { GuestHostsCard } from "@/components/events/GuestHostsCard";
import { Pagination } from "@/components/ui/Pagination";
import { Tabs, type TabItem } from "@/components/ui/Tabs";
import { cn } from "@/lib/cn";
import { usePolling } from "@/lib/hooks/usePolling";

const AUTO_REFRESH_MS = 10000;
// Pull the full feed at least this often even with no new car (guest edits
// made on another screen, the gate watcher's default host mark).
const FULL_REFRESH_MS = 60_000;
const PAGE_SIZE = 10;
// How long the lobbyist's own pick / panel work holds off auto-follow.
const PIN_MS = 3 * 60_000;

const SUB_TABS: TabItem[] = [
  { value: "history", label: "היסטוריה אחרונה" },
  { value: "search", label: "חיפוש רכבים" },
];

function formatCamera(cameraId: number | null): string {
  if (cameraId === null) return "-";
  if (cameraId === 1) return "Entry";
  if (cameraId === 3) return "Entry1";
  return `מצלמה ${cameraId}`;
}

/**
 * "מאושר" — the parking system already knows this car (resident / registered).
 * Same rule as the status pill. Approved cars can't be made guests: the
 * lobbyist kept tapping the wrong (approved) row by mistake.
 */
function isApproved(status: string): boolean {
  return Boolean(status) && status.toUpperCase() !== "INVALID";
}

const APPROVED_NO_GUEST = "רכב מאושר — לא ניתן לרשום כאורח";

function statusClassName(status: string): string {
  return status.toUpperCase() === "VALID"
    ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300"
    : "bg-zinc-100 text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300";
}

/**
 * Label + colour for the building tag. "boutique" is our lane (cam-3 confirmed);
 * "manhattan" is the neighbour lane that only the outdoor gate camera sees.
 */
function buildingTag(building: CarBuilding): { text: string; className: string } {
  return building === "boutique"
    ? {
        text: "בוטיק",
        className:
          "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300",
      }
    : {
        text: "מנהטן",
        className:
          "bg-rose-100 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300",
      };
}

function imageUrl(path: string | null): string | null {
  if (!path) return null;
  return `/api/slpr/image?path=${encodeURIComponent(path)}`;
}

/**
 * The LPR camera saves TWO files per read: the wide scene ("<base>.jpeg", the
 * only path stored in the DB) and a tight license-plate crop
 * ("<base>_plate.jpeg", not in the DB). Derive the crop's proxy URL from the
 * scene path by inserting "_plate" before the extension. Returns null when the
 * final path segment has no extension to splice into.
 */
function plateCropUrl(path: string | null): string | null {
  if (!path) return null;
  const dot = path.lastIndexOf(".");
  const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (dot <= slash) return null;
  return imageUrl(`${path.slice(0, dot)}_plate${path.slice(dot)}`);
}

/** Local-date YYYY-MM-DD for an <input type="date"> value (not UTC). */
function toYmd(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Compact "DD/MM HH:MM" for the table — drops year and seconds. The full
 * timestamp stays available via the cell's title (hover). Falls back to the
 * raw value if the shape is unexpected.
 */
function formatEventTime(raw: string): string {
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!match) return raw;
  const [, , month, day, hour, minute] = match;
  return `${day}/${month} ${hour}:${minute}`;
}

/**
 * Like formatEventTime but keeps the year — used only in the visit-history
 * panel, where "first seen" can be more than a year ago and the bare
 * "DD/MM" would be ambiguous.
 */
function formatEventTimeWithYear(raw: string): string {
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!match) return raw;
  const [, year, month, day, hour, minute] = match;
  return `${day}/${month}/${year} ${hour}:${minute}`;
}

/**
 * One-line "who is this guest for" text: the host marked for this entry when
 * there is one, else every linked host.
 */
function guestHostLine(row: SlprCarEventRow): string {
  if (row.visit) {
    return [
      "הגיע אל:",
      row.visit.apartmentNumber ? `דירה ${row.visit.apartmentNumber} ·` : null,
      row.visit.residentName,
    ]
      .filter(Boolean)
      .join(" ");
  }
  return [
    row.guest?.apartmentNumber ? `דירה ${row.guest.apartmentNumber}` : null,
    row.guest?.residentName,
  ]
    .filter(Boolean)
    .join(" · ");
}

function DetailRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[4.75rem_1fr] items-center gap-2 text-xs">
      <span className="text-foreground/60">{label}</span>
      <span className="min-h-7 rounded-md border border-black/10 bg-black/[0.02] px-2 py-1.5 dark:border-white/10 dark:bg-white/[0.04]">
        {value || "-"}
      </span>
    </div>
  );
}

/**
 * The zoomed license-plate crop the LPR camera saved next to the scene. Renders
 * nothing when the sibling "_plate" file is missing (older reads / no-match
 * shots) — pass a `key` tied to the source so the failed state resets on change.
 */
function PlateCrop({
  path,
  plate,
  className,
}: {
  path: string | null;
  plate: string;
  className?: string;
}) {
  const src = plateCropUrl(path);
  const [failed, setFailed] = useState(false);
  if (!src || failed) return null;
  return (
    <div
      className={cn(
        "w-fit overflow-hidden rounded border border-black/10 bg-black dark:border-white/10",
        className
      )}
    >
      <NextImage
        src={src}
        alt={`לוחית רישוי ${plate}`}
        width={160}
        height={120}
        unoptimized
        onError={() => setFailed(true)}
        className="h-full w-auto object-contain"
      />
    </div>
  );
}

function CarDetails({
  row,
  onGuestChanged,
  onInteract,
}: {
  row: SlprCarEventRow | null;
  onGuestChanged: () => void;
  /** Any click / key in the panel (React events bubble out of the gallery's portal too). */
  onInteract: () => void;
}) {
  const src = imageUrl(row?.imagePath ?? null);
  const [galleryOpen, setGalleryOpen] = useState(false);

  // All shots of this one car passage (the displayed event + sibling reads from
  // other cameras within ~2 min), so a plate the gate cam missed can be read off
  // another angle. Fetched per selected row; the SLPR query is tiny + indexed.
  const [passage, setPassage] = useState<CarPassageImage[]>([]);
  useEffect(() => {
    let active = true;
    setPassage([]);
    const id = row?.id;
    const plate = row?.plate;
    if (!id || !plate) return;
    getCarPassageImages(id, plate)
      .then((imgs) => {
        if (active) setPassage(imgs);
      })
      .catch(() => {
        /* leave empty -> the gallery falls back to the single event image */
      });
    return () => {
      active = false;
    };
  }, [row?.id, row?.plate]);

  // Gallery sources: every passage shot when we have them, else just the event's
  // own image. Each captioned with its camera + timestamp.
  const galleryImages = useMemo(() => {
    if (passage.length > 0) {
      return passage
        .map((e) => ({ url: imageUrl(e.imagePath), e }))
        .filter((x): x is { url: string; e: CarPassageImage } => Boolean(x.url))
        .map(({ url, e }) => ({
          src: url,
          alt: `תמונת רכב ${row?.plate ?? ""}`,
          caption: `${formatCamera(e.cameraId)} · ${e.eventTime}`,
        }));
    }
    return src ? [{ src, alt: `תמונת רכב ${row?.plate ?? ""}` }] : [];
  }, [passage, src, row?.plate]);

  // Open the gallery on the shot the lobby was already looking at.
  const galleryStart = useMemo(() => {
    const i = passage.findIndex((e) => e.id === row?.id);
    return i >= 0 ? i : 0;
  }, [passage, row?.id]);

  // Which passage shot is shown inline; starts on the selected event, the hover
  // arrows flip through the others without opening the full gallery.
  const [viewIndex, setViewIndex] = useState(0);
  useEffect(() => {
    setViewIndex(galleryStart);
  }, [galleryStart]);

  const viewPath =
    passage.length > 0
      ? passage[Math.min(viewIndex, passage.length - 1)]?.imagePath ?? null
      : row?.imagePath ?? null;
  const viewSrc = imageUrl(viewPath);

  const identityCaption =
    row && (row.guest || row.registeredOwner) ? (
      <>
        <span className="text-sm font-semibold leading-tight">
          {row.guest
            ? `אורח מזוהה: ${row.guest.guestName || "אורח ידוע"}`
            : `רכב רשום: ${row.registeredOwner!.name}`}
        </span>
        {(row.guest
          ? row.guest.apartmentNumber || row.guest.residentName
          : row.registeredOwner!.apartment) && (
          <span className="text-xs leading-tight opacity-80">
            {row.guest
              ? guestHostLine(row)
              : `דירה ${row.registeredOwner!.apartment}`}
          </span>
        )}
      </>
    ) : null;

  if (!row) {
    return (
      <aside className="rounded-lg border border-dashed border-black/10 p-6 text-center text-sm opacity-60 dark:border-white/10">
        בחר רכב מהרשימה כדי לראות פרטים
      </aside>
    );
  }

  return (
    <aside
      onPointerDownCapture={onInteract}
      onKeyDownCapture={onInteract}
      className="rounded-lg border border-black/10 bg-black/[0.015] p-3 dark:border-white/10 dark:bg-white/[0.025]"
    >
      <div className="mb-3 flex items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">מידע בזמן אמת</h3>
          <p className="text-xs text-foreground/60" dir="ltr">
            #{row.id}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {(() => {
            const tag = buildingTag(row.building);
            return (
              <span
                className={cn(
                  "inline-flex h-7 items-center rounded-full px-3 text-xs font-semibold",
                  tag.className
                )}
              >
                {tag.text}
              </span>
            );
          })()}
          <span
            className={cn(
              "inline-flex h-7 items-center rounded-full px-3 text-xs font-semibold",
              statusClassName(row.status)
            )}
            dir="ltr"
          >
            {row.status && row.status.toUpperCase() != "INVALID" ?  "מאושר" : "לא מאושר"}
          </span>
        </div>
      </div>

      {viewSrc ? (
        <div className="mb-3 space-y-2">
          <PlateCrop
            key={viewPath ?? "none"}
            path={viewPath}
            plate={row.plate}
            className="mx-auto h-12"
          />
          <div className="group relative w-full overflow-hidden rounded-md border border-black/10 bg-black dark:border-white/10">
            <button
              type="button"
              onClick={() => setGalleryOpen(true)}
              aria-label="הגדל תמונה"
              className="block w-full cursor-zoom-in"
            >
              <NextImage
                src={viewSrc}
                alt={`תמונת רכב ${row.plate}`}
                width={560}
                height={360}
                unoptimized
                className="max-h-[240px] w-full object-contain transition-transform duration-200 group-hover:scale-[1.02]"
              />
            </button>
            {identityCaption && (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-center bg-black/35 px-3 py-1.5 text-center text-white backdrop-blur-md">
                {identityCaption}
              </div>
            )}
            {passage.length > 1 && (
              <>
                <div className="pointer-events-none absolute end-2 top-2 inline-flex items-center gap-1 rounded-full bg-black/55 px-2 py-1 text-[11px] font-medium text-white backdrop-blur-md">
                  <Images size={12} />
                  {passage.length} תמונות
                </div>
                {/* RTL: previous = right edge (►), next = left edge (◄) */}
                <button
                  type="button"
                  onClick={() =>
                    setViewIndex((i) => (i - 1 + passage.length) % passage.length)
                  }
                  aria-label="התמונה הקודמת"
                  className="absolute start-1 top-1/2 z-10 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-black/45 text-white opacity-0 transition-opacity hover:bg-black/70 group-hover:opacity-100"
                >
                  <ChevronRight size={16} />
                </button>
                <button
                  type="button"
                  onClick={() => setViewIndex((i) => (i + 1) % passage.length)}
                  aria-label="התמונה הבאה"
                  className="absolute end-1 top-1/2 z-10 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-black/45 text-white opacity-0 transition-opacity hover:bg-black/70 group-hover:opacity-100"
                >
                  <ChevronLeft size={16} />
                </button>
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="mb-3 rounded-md border border-dashed border-black/10 p-6 text-center text-sm opacity-60 dark:border-white/10">
          אין תמונה לאירוע הזה
        </div>
      )}

      <div className="mb-3 grid grid-cols-[1fr_4.5rem] gap-2">
        <div className="space-y-2">
          <DetailRow label="מספר רישוי" value={<span dir="ltr">{row.plate}</span>} />
          <DetailRow label="תאריך" value={<span dir="ltr">{row.eventTime}</span>} />
          <DetailRow label="מצלמה" value={formatCamera(row.cameraId)} />
          <DetailRow
            label="לקוח"
            value={row.customerId && row.customerId > 0 ? row.customerId : "-"}
          />
        </div>
        <div className="flex h-[6.5rem] items-center justify-center rounded-md border border-black/10 bg-zinc-100 dark:border-white/10 dark:bg-zinc-900">
          <UserRound size={42} className="text-zinc-500" />
        </div>
      </div>

      <GuestHostsCard
        key={row.id}
        eventId={row.id}
        plate={row.plate}
        guest={row.guest}
        visit={row.visit}
        addDisabledReason={isApproved(row.status) ? APPROVED_NO_GUEST : null}
        onChanged={onGuestChanged}
      />

      {!row.guest && row.registeredOwner && (
        <div className="mb-3 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-xs dark:border-sky-900 dark:bg-sky-950/30">
          <div className="font-semibold text-sky-700 dark:text-sky-300">
            רכב רשום: {row.registeredOwner.name}
          </div>
          {row.registeredOwner.apartment && (
            <div className="mt-0.5 opacity-70">
              דירה {row.registeredOwner.apartment}
            </div>
          )}
        </div>
      )}

      {row.visitStats && (
        <div className="mb-3 rounded-md border border-black/10 px-3 py-2 text-xs dark:border-white/10">
          <div className="mb-1.5 font-semibold opacity-80">היסטוריית כניסות</div>
          <div className="grid grid-cols-[1fr_auto] gap-y-1">
            <span className="opacity-60">סה״כ כניסות</span>
            <span className="text-end font-medium tabular-nums">
              {row.visitStats.visits}
            </span>
            {row.visitStats.firstSeen && (
              <>
                <span className="opacity-60">נראה לראשונה</span>
                <span className="text-end" dir="ltr">
                  {formatEventTimeWithYear(row.visitStats.firstSeen)}
                </span>
              </>
            )}
            {row.visitStats.lastSeen && (
              <>
                <span className="opacity-60">נראה לאחרונה</span>
                <span className="text-end" dir="ltr">
                  {formatEventTimeWithYear(row.visitStats.lastSeen)}
                </span>
              </>
            )}
          </div>
        </div>
      )}

      <div className="mt-2 truncate rounded-md border border-black/10 px-2 py-1.5 text-[11px] opacity-70 dark:border-white/10" dir="ltr">
        {row.imagePath || "-"}
      </div>

      {galleryImages.length > 0 && (
        <Gallery
          open={galleryOpen}
          onClose={() => setGalleryOpen(false)}
          images={galleryImages}
          startIndex={passage.length > 0 ? viewIndex : 0}
        />
      )}
    </aside>
  );
}

/**
 * The consolidated "what do we know about this plate" card shown after a
 * plate-check search. Reuses the same visual language as the live-feed details
 * panel (status pill, building tag, owner/guest blocks, visit history) and adds
 * a strip of recent camera reads.
 */
function CloseLookupButton({ onClose }: { onClose: () => void }) {
  return (
    <button
      type="button"
      onClick={onClose}
      aria-label="סגור"
      title="סגור"
      className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-black/10 text-foreground/60 transition-colors hover:bg-black/[0.04] hover:text-foreground dark:border-white/10 dark:hover:bg-white/[0.06]"
    >
      <X size={15} />
    </button>
  );
}

function PlateLookupCard({
  result,
  ranged = false,
  onUseForGuest,
  onClose,
}: {
  result: PlateLookupResult;
  ranged?: boolean;
  onUseForGuest: (plate: string, guestName?: string | null) => void;
  onClose: () => void;
}) {
  if (!result.found) {
    return (
      <div className="relative rounded-lg border border-dashed border-black/15 bg-black/[0.015] p-6 text-center dark:border-white/15 dark:bg-white/[0.025]">
        <div className="absolute end-2 top-2">
          <CloseLookupButton onClose={onClose} />
        </div>
        <p className="text-sm font-semibold">לא נמצא מידע על הרכב</p>
        <p className="mt-1 text-xs opacity-60">
          {ranged
            ? "אין רישום, אורח מזוהה או כניסות בטווח התאריכים שנבחר עבור "
            : "אין רישום, אורח מזוהה או היסטוריית כניסות עבור "}
          <span dir="ltr" className="font-mono">
            {result.plate}
          </span>
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-black/10 bg-black/[0.015] p-3 dark:border-white/10 dark:bg-white/[0.025]">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-mono text-lg font-bold" dir="ltr">
            {result.plate}
          </span>
          <button
            type="button"
            onClick={() => onUseForGuest(result.plate, result.guest?.guestName)}
            disabled={Boolean(result.registeredCar)}
            title={
              result.registeredCar
                ? APPROVED_NO_GUEST
                : "רישום חניית אורח עם רישוי זה"
            }
            aria-label={`רישום חניית אורח עם רישוי ${result.plate}`}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-black/10 transition-colors hover:border-red-300 hover:bg-red-50 hover:text-red-700 disabled:cursor-not-allowed disabled:opacity-40 dark:border-white/10 dark:hover:border-red-900 dark:hover:bg-red-950/40 dark:hover:text-red-300"
          >
            <UserRoundPlus size={16} />
          </button>
        </div>
        <div className="flex items-center gap-2">
          {result.building && (
            <span
              className={cn(
                "inline-flex h-7 items-center rounded-full px-3 text-xs font-semibold",
                buildingTag(result.building).className
              )}
            >
              {buildingTag(result.building).text}
            </span>
          )}
          <CloseLookupButton onClose={onClose} />
        </div>
      </div>

      {result.guest && (
        <div className="mb-3 rounded-md border border-orange-200 bg-orange-50 px-3 py-2 text-xs dark:border-orange-900 dark:bg-orange-950/30">
          <div className="font-semibold text-orange-700 dark:text-orange-300">
            אורח מזוהה: {result.guest.guestName || "אורח ידוע"}
          </div>
          {(result.guest.apartmentNumber || result.guest.residentName) && (
            <div className="mt-0.5 opacity-70">
              {result.guest.apartmentNumber ? `דירה ${result.guest.apartmentNumber}` : ""}
              {result.guest.apartmentNumber && result.guest.residentName ? " · " : ""}
              {result.guest.residentName ?? ""}
            </div>
          )}
        </div>
      )}

      {result.registeredCar && (
        <div className="mb-3 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-xs dark:border-sky-900 dark:bg-sky-950/30">
          <div className="font-semibold text-sky-700 dark:text-sky-300">
            {result.registeredCar.isEmployee ? "רכב עובד רשום" : "רכב רשום"}:{" "}
            {result.registeredCar.name}
          </div>
          <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 opacity-70">
            {result.registeredCar.apartment && (
              <span>דירה {result.registeredCar.apartment}</span>
            )}
            {result.registeredCar.phone && (
              <span className="inline-flex items-center gap-1" dir="ltr">
                <Phone size={11} />
                {result.registeredCar.phone}
              </span>
            )}
          </div>
        </div>
      )}

      {!result.guest && !result.registeredCar && (
        <div className="mb-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300">
          רכב לא מוכר — אין רישום או אורח מזוהה. נראה במצלמות בלבד.
        </div>
      )}

      {ranged && !result.visitStats && (
        <div className="mb-3 rounded-md border border-black/10 px-3 py-2 text-xs opacity-70 dark:border-white/10">
          אין כניסות בטווח התאריכים שנבחר
        </div>
      )}

      {result.visitStats && (
        <div className="mb-3 rounded-md border border-black/10 px-3 py-2 text-xs dark:border-white/10">
          <div className="mb-1.5 font-semibold opacity-80">
            {ranged ? "כניסות בטווח שנבחר" : "היסטוריית כניסות"}
          </div>
          <div className="grid grid-cols-[1fr_auto] gap-y-1">
            <span className="opacity-60">סה״כ כניסות</span>
            <span className="text-end font-medium tabular-nums">
              {result.visitStats.visits}
            </span>
            {result.visitStats.firstSeen && (
              <>
                <span className="opacity-60">נראה לראשונה</span>
                <span className="text-end" dir="ltr">
                  {formatEventTimeWithYear(result.visitStats.firstSeen)}
                </span>
              </>
            )}
            {result.visitStats.lastSeen && (
              <>
                <span className="opacity-60">נראה לאחרונה</span>
                <span className="text-end" dir="ltr">
                  {formatEventTimeWithYear(result.visitStats.lastSeen)}
                </span>
              </>
            )}
          </div>
        </div>
      )}

      {result.recentEvents.length > 0 && (
        <div>
          <div className="mb-1.5 text-xs font-semibold opacity-80">
            {ranged ? "כניסות בטווח" : "כניסות אחרונות"}{" "}
            <span className="font-normal opacity-60">({result.recentEvents.length})</span>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
            {result.recentEvents.map((event) => {
              const src = imageUrl(event.imagePath);
              return (
                <div
                  key={event.id}
                  className="overflow-hidden rounded-md border border-black/10 dark:border-white/10"
                >
                  <PlateCrop
                    path={event.imagePath}
                    plate={result.plate}
                    className="mx-auto mt-1 h-7"
                  />
                  {src ? (
                    <NextImage
                      src={src}
                      alt={`תמונת רכב ${result.plate}`}
                      width={280}
                      height={160}
                      unoptimized
                      className="h-24 w-full bg-black object-contain"
                    />
                  ) : (
                    <div className="flex h-24 w-full items-center justify-center bg-zinc-100 dark:bg-zinc-900">
                      <ImageIcon size={20} className="text-zinc-500" />
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-1 px-2 py-1 text-[10px] opacity-70">
                    <span dir="ltr" title={event.eventTime}>
                      {formatEventTime(event.eventTime)}
                    </span>
                    <span>{formatCamera(event.cameraId)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

type CarsTabProps = {
  onUseForGuest: (plate: string, guestName?: string | null) => void;
};

export function CarsTab({ onUseForGuest }: CarsTabProps) {
  // Inner view: the live "recent history" feed vs the plate-check search. Both
  // states live here so switching tabs preserves the search result, and the
  // feed keeps auto-refreshing in the background while the search tab is shown.
  const [subTab, setSubTab] = useState<string>("history");
  const [rows, setRows] = useState<SlprCarEventRow[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  // When on, show only cars that actually entered our building (בוטיק) and drop
  // the now-redundant building column. Default OFF — show all lanes (incl. the
  // neighbour מנהטן); press the toggle to narrow to our own (בוטיק) cars.
  const [boutiqueOnly, setBoutiqueOnly] = useState(false);
  // --- Plate-check lookup (type a plate -> consolidated "what we know" card) ---
  const [lookupInput, setLookupInput] = useState("");
  const [lookupFrom, setLookupFrom] = useState("");
  const [lookupTo, setLookupTo] = useState("");
  const [lookupResult, setLookupResult] = useState<PlateLookupResult | null>(null);
  // The range that produced the current result, so labels stay accurate even if
  // the inputs are edited before the next search.
  const [resultRanged, setResultRanged] = useState(false);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  // Tracks the newest row id we've seen so we can auto-follow new arrivals
  // without overriding a manual selection between them.
  const lastTopIdRef = useRef<number | null>(null);
  // Mirrors `page` so the live-refresh callback can read it without becoming
  // a dependency (which would tear down and rebuild the refresh interval).
  const pageRef = useRef(1);
  useEffect(() => {
    pageRef.current = page;
  }, [page]);
  // Until when a new car must NOT take over the details panel. Bumped by any
  // click/typing in the panel (incl. its gallery) or picking a row; after
  // PIN_MS of quiet the panel follows new arrivals again.
  const pinnedUntilRef = useRef(0);
  const pinSelection = useCallback(() => {
    pinnedUntilRef.current = Date.now() + PIN_MS;
  }, []);

  // The rows actually rendered — filtered to בוטיק when the toggle is on.
  const visibleRows = useMemo(
    () => (boutiqueOnly ? rows.filter((row) => row.building === "boutique") : rows),
    [rows, boutiqueOnly]
  );

  const selectedRow = useMemo(
    () =>
      visibleRows.find((row) => row.id === selectedId) ?? visibleRows[0] ?? null,
    [visibleRows, selectedId]
  );

  const totalPages = Math.max(1, Math.ceil(visibleRows.length / PAGE_SIZE));
  const pagedRows = useMemo(
    () => visibleRows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [visibleRows, page]
  );

  // Keep the current page in range as the feed shrinks (old rows fall off).
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  // `force` = always pull the full feed (refresh button, after a guest change).
  // Otherwise a tick first asks the cheap, server-cached "newest car" read and
  // skips the full ~1,000-row feed when nothing new arrived — with a full pull
  // at least every FULL_REFRESH_MS to pick up guest edits made elsewhere.
  const lastFullLoadRef = useRef(0);
  const load = useCallback(async (force = false) => {
    try {
      setError(null);
      if (!force && Date.now() - lastFullLoadRef.current < FULL_REFRESH_MS) {
        const head = await fetch("/api/cars/latest", { cache: "no-store" });
        const latest = head.ok ? ((await head.json()) as LatestCarEvent | null) : null;
        if (latest && latest.id === lastTopIdRef.current) return;
      }
      const res = await fetch("/api/cars/feed?days=3", { cache: "no-store" });
      if (!res.ok) throw new Error("טעינת הרכבים נכשלה");
      const result = (await res.json()) as SlprCarEventRow[];
      lastFullLoadRef.current = Date.now();
      setRows(result);
      const newestId = result[0]?.id ?? null;
      const isNewCar = newestId !== null && newestId !== lastTopIdRef.current;
      lastTopIdRef.current = newestId;
      setSelectedId((current) => {
        // A new car entered -> auto-jump the details to it, but only while
        // viewing the live (first) page so we don't yank a user browsing history,
        // and not while the lobbyist is working on a car (picked a row, typing a
        // guest name, gallery open) — that would wipe what they were doing.
        if (isNewCar && pageRef.current === 1 && Date.now() >= pinnedUntilRef.current) {
          return newestId;
        }
        // Otherwise keep the manual selection as long as it's still present.
        if (current && result.some((row) => row.id === current)) return current;
        return newestId;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "טעינת הרכבים נכשלה");
    } finally {
      setLoading(false);
    }
  }, []);

  const runLookup = useCallback(
    async (override?: { from: string; to: string }) => {
      const q = lookupInput.trim();
      if (!q) return;
      const from = override ? override.from : lookupFrom;
      const to = override ? override.to : lookupTo;
      if (from && to && from > to) {
        setLookupError('טווח התאריכים אינו תקין ("מתאריך" מאוחר מ"עד")');
        return;
      }
      setLookupLoading(true);
      setLookupError(null);
      try {
        const result = await lookupPlate(q, { from, to });
        setLookupResult(result);
        setResultRanged(Boolean(from || to));
        if (!result) setLookupError("יש להזין מספר רישוי תקין");
      } catch (err) {
        setLookupResult(null);
        setLookupError(err instanceof Error ? err.message : "בדיקת הרכב נכשלה");
      } finally {
        setLookupLoading(false);
      }
    },
    [lookupInput, lookupFrom, lookupTo]
  );

  // Quick-range presets: week / month / all-time. Set the inputs and, if a plate
  // is already typed, immediately re-run the check on the new range.
  const applyPreset = useCallback(
    (kind: "week" | "month" | "all") => {
      let from = "";
      let to = "";
      if (kind !== "all") {
        const today = new Date();
        const start = new Date(today);
        if (kind === "week") start.setDate(start.getDate() - 7);
        else start.setMonth(start.getMonth() - 1);
        from = toYmd(start);
        to = toYmd(today);
      }
      setLookupFrom(from);
      setLookupTo(to);
      if (lookupInput.trim()) runLookup({ from, to });
    },
    [lookupInput, runLookup]
  );

  const clearLookup = useCallback(() => {
    setLookupInput("");
    setLookupFrom("");
    setLookupTo("");
    setLookupResult(null);
    setResultRanged(false);
    setLookupError(null);
  }, []);

  // Live feed: only while the history sub-tab is open and the browser tab is
  // visible; coming back to either refreshes at once.
  usePolling(() => load(), AUTO_REFRESH_MS, {
    pauseWhenHidden: true,
    enabled: subTab === "history",
  });
  const reloadFeed = useCallback(() => load(true), [load]);

  return (
    <div className="space-y-4">
      <Tabs tabs={SUB_TABS} value={subTab} onChange={setSubTab} />

      {subTab === "search" && (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          runLookup();
        }}
        className="max-w-2xl rounded-lg border border-black/10 bg-black/[0.015] p-3 dark:border-white/10 dark:bg-white/[0.025]"
      >
        <label
          htmlFor="plate-lookup"
          className="mb-2 flex items-center gap-1.5 text-sm font-medium opacity-80"
        >
          <Search size={15} />
          בדיקת רכב לפי מספר רישוי
        </label>
        <div className="flex items-center gap-2">
          <Input
            id="plate-lookup"
            value={lookupInput}
            onChange={(e) => setLookupInput(e.target.value)}
            placeholder="לדוגמה: 12-345-67"
            dir="ltr"
            autoComplete="off"
            submitOnEnter
            className="flex-1"
          />
          <Button
            type="submit"
            size="sm"
            disabled={lookupLoading || !lookupInput.trim()}
          >
            {lookupLoading ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Search size={14} />
            )}
            בדוק
          </Button>
          {lookupError && !lookupResult && (
            <Button type="button" variant="outline" size="sm" onClick={clearLookup}>
              <X size={14} />
              נקה
            </Button>
          )}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
          <span className="opacity-60">טווח תאריכים (אופציונלי):</span>
          <label className="flex items-center gap-1">
            <span className="opacity-60">מתאריך</span>
            <Input
              type="date"
              value={lookupFrom}
              onChange={(e) => setLookupFrom(e.target.value)}
              max={lookupTo || undefined}
              dir="ltr"
              submitOnEnter
              className="h-8 w-36"
            />
          </label>
          <label className="flex items-center gap-1">
            <span className="opacity-60">עד</span>
            <Input
              type="date"
              value={lookupTo}
              onChange={(e) => setLookupTo(e.target.value)}
              min={lookupFrom || undefined}
              dir="ltr"
              submitOnEnter
              className="h-8 w-36"
            />
          </label>
          <div className="flex items-center gap-1">
            <Button type="button" variant="outline" size="sm" onClick={() => applyPreset("week")}>
              שבוע
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => applyPreset("month")}>
              חודש
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => applyPreset("all")}>
              הכל
            </Button>
          </div>
        </div>
        {lookupError && (
          <p className="mt-2 text-xs text-red-600 dark:text-red-400">{lookupError}</p>
        )}
        {lookupResult && (
          <div className="mt-3">
            <PlateLookupCard
              result={lookupResult}
              ranged={resultRanged}
              onUseForGuest={onUseForGuest}
              onClose={clearLookup}
            />
          </div>
        )}
      </form>
      )}

      {subTab === "history" && (
      <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium opacity-80">רכבים אחרונים</h2>
          <p className="text-xs opacity-60">3 הימים האחרונים · מתעדכן אוטומטית כל 10 שניות</p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant={boutiqueOnly ? "primary" : "outline"}
            size="sm"
            onClick={() => {
              setBoutiqueOnly((on) => !on);
              setPage(1);
            }}
            aria-pressed={boutiqueOnly}
            title="הצג רק רכבים שנכנסו לבניין שלנו (הסתר מנהטן)"
          >
            <Building2 size={14} />
            רק בוטיק
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setLoading(true);
              void reloadFeed();
            }}
            disabled={loading}
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            רענון
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-950 dark:bg-red-950/30 dark:text-red-300">
          {error}
        </div>
      )}

      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_18rem] 2xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-3">
        <div className="overflow-hidden rounded-lg border border-black/10 dark:border-white/10">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-xs">
              <thead className="bg-black/[0.02] text-[11px] uppercase tracking-wide dark:bg-white/[0.03]">
                <tr className="border-b border-black/10 opacity-70 dark:border-white/10">
                  <th className="px-3 py-2 font-medium text-start">מספר רישוי</th>
                  <th className="px-3 py-2 font-medium text-start">תאריך</th>
                  <th className="px-3 py-2 font-medium text-start">סטטוס</th>
                  {!boutiqueOnly && (
                    <th className="px-3 py-2 font-medium text-start">בניין</th>
                  )}
                  <th className="px-3 py-2 font-medium text-start">אורח מזוהה</th>
                  <th className="px-3 py-2 font-medium text-center">רישום אורח</th>
                  <th className="px-3 py-2 font-medium text-center">פרטים</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5 dark:divide-white/5">
                {loading && rows.length === 0 ? (
                  <tr>
                    <td
                      className="px-3 py-7 text-center opacity-60"
                      colSpan={boutiqueOnly ? 6 : 7}
                    >
                      טוען רכבים...
                    </td>
                  </tr>
                ) : visibleRows.length === 0 ? (
                  <tr>
                    <td
                      className="px-3 py-7 text-center opacity-60"
                      colSpan={boutiqueOnly ? 6 : 7}
                    >
                      {boutiqueOnly
                        ? "אין רכבים שנכנסו לבניין להצגה"
                        : "אין אירועי רכבים להצגה"}
                    </td>
                  </tr>
                ) : (
                  pagedRows.map((row) => {
                    const selected = row.id === selectedRow?.id;
                    return (
                      <tr
                        key={row.id}
                        className={cn(
                          "transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.03]",
                          selected && "bg-red-50/60 dark:bg-red-950/20",
                          // Fade the neighbour-lane (מנהטן) rows so the lobby
                          // display reads as "our cars" at a glance.
                          row.building === "manhattan" && !selected && "opacity-45"
                        )}
                      >
                        <td className="px-3 py-2.5 font-mono font-semibold align-top" dir="ltr">
                          {row.plate || "-"}
                          {row.visitStats && (
                            <div
                              dir="rtl"
                              className={cn(
                                "mt-0.5 font-sans text-[11px] font-normal",
                                row.visitStats.visits <= 1
                                  ? "text-amber-600 dark:text-amber-400"
                                  : "opacity-55"
                              )}
                              title="מספר הכניסות שתועדו לרכב זה (לפי המצלמות)"
                            >
                              {row.visitStats.visits <= 1
                                ? "כניסה ראשונה"
                                : `${row.visitStats.visits} כניסות`}
                            </div>
                          )}
                        </td>
                        <td
                          className="whitespace-nowrap px-3 py-2.5"
                          dir="ltr"
                          title={row.eventTime || undefined}
                        >
                          {formatEventTime(row.eventTime) || "-"}
                        </td>
                        <td className="px-3 py-2.5">
                          <span
                            className={cn(
                              "inline-flex h-5 items-center rounded-full px-2 text-[11px] font-medium",
                              statusClassName(row.status)
                            )}
                            dir="ltr"
                          >
                           {row.status && row.status.toUpperCase() != "INVALID" ?  "מאושר" : "לא מאושר"}
                          </span>
                        </td>
                        {!boutiqueOnly && (
                          <td className="px-3 py-2.5">
                            {(() => {
                              const tag = buildingTag(row.building);
                              return (
                                <span
                                  className={cn(
                                    "inline-flex h-5 items-center rounded-full px-2 text-[11px] font-medium",
                                    tag.className
                                  )}
                                >
                                  {tag.text}
                                </span>
                              );
                            })()}
                          </td>
                        )}
                        <td className="px-3 py-2.5">
                          {row.guest ? (
                            <div className="flex flex-col">
                              <span className="font-medium text-orange-700 dark:text-orange-300">
                                {row.guest.guestName || "אורח ידוע"}
                              </span>
                              {(row.visit || row.guest.apartmentNumber) && (
                                <span
                                  className={cn(
                                    "text-[11px]",
                                    row.visit
                                      ? "font-medium text-emerald-700 dark:text-emerald-300"
                                      : "opacity-60"
                                  )}
                                >
                                  {guestHostLine(row)}
                                </span>
                              )}
                            </div>
                          ) : row.registeredOwner ? (
                            <div className="flex flex-col">
                              <span className="font-medium text-sky-700 dark:text-sky-300">
                                {row.registeredOwner.name}
                              </span>
                              <span className="text-[11px] opacity-60">
                                רכב רשום
                                {row.registeredOwner.apartment
                                  ? ` · דירה ${row.registeredOwner.apartment}`
                                  : ""}
                              </span>
                            </div>
                          ) : (
                            <span className="opacity-40">-</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          <button
                            type="button"
                            onClick={() =>
                              onUseForGuest(row.plate, row.guest?.guestName)
                            }
                            disabled={!row.plate || isApproved(row.status)}
                            aria-label={`רישום חניית אורח עם רישוי ${row.plate}`}
                            title={
                              isApproved(row.status)
                                ? APPROVED_NO_GUEST
                                : "רישום חניית אורח עם רישוי זה"
                            }
                            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-black/10 transition-colors hover:border-red-300 hover:bg-red-50 hover:text-red-700 disabled:cursor-not-allowed disabled:opacity-40 dark:border-white/10 dark:hover:border-red-900 dark:hover:bg-red-950/40 dark:hover:text-red-300"
                          >
                            <UserRoundPlus size={16} />
                          </button>
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          <button
                            type="button"
                            onClick={() => {
                              pinSelection();
                              setSelectedId(row.id);
                            }}
                            aria-label={`הצג פרטים עבור ${row.plate}`}
                            className={cn(
                              "inline-flex h-8 w-8 items-center justify-center rounded-md border transition-colors",
                              selected
                                ? "border-red-300 bg-red-100 text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
                                : "border-black/10 hover:bg-black/[0.04] dark:border-white/10 dark:hover:bg-white/[0.06]"
                            )}
                          >
                            <ImageIcon size={16} />
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

          {visibleRows.length > 0 && (
            <Pagination
              page={page}
              totalPages={totalPages}
              pageSize={PAGE_SIZE}
              total={visibleRows.length}
              onPageChange={setPage}
            />
          )}
        </div>

        <CarDetails row={selectedRow} onGuestChanged={reloadFeed} onInteract={pinSelection} />
      </div>
      </div>
      )}
    </div>
  );
}
