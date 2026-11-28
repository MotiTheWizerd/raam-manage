"use client";

import { Circle, CircleCheck, Loader2, UserRoundPlus, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import {
  addGuestHost,
  forgetResidentGuest,
  removeGuestHost,
  setGuestVisit,
  type GuestVisit,
  type RecognizedGuest,
} from "@/app/events/cars-actions";
import { cn } from "@/lib/cn";
import { useSelectedResident } from "@/components/PreferencesProvider";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { DeleteEventButton } from "./DeleteEventButton";

/**
 * The guest block of the cars details panel: who this plate visits (a guest can
 * visit several residents) and a "הוסף כאורח" button that links the plate to
 * the resident picked in the top search box. Pass `key={plate}` so the name
 * field resets when the selected car changes.
 */
export function GuestHostsCard({
  eventId,
  plate,
  guest,
  visit,
  addDisabledReason = null,
  onChanged,
}: {
  eventId: number;
  plate: string;
  guest: RecognizedGuest | null;
  visit: GuestVisit | null;
  /** When set (e.g. an approved car), adding a host is off and this shows. */
  addDisabledReason?: string | null;
  onChanged: () => void;
}) {
  const resident = useSelectedResident();
  const [guestName, setGuestName] = useState("");
  const [pending, setPending] = useState(false);
  const [removingId, setRemovingId] = useState<number | null>(null);
  const [markingId, setMarkingId] = useState<number | null>(null);

  // A visit marked on a host that was unlinked since — still shown, from the
  // snapshot, so the record of this entry never silently disappears.
  const orphanVisit =
    visit && !guest?.hosts.some((h) => h.residentId === visit.residentId)
      ? visit
      : null;

  /** Tap a host to mark this entry as visiting them; tap again to clear. */
  async function mark(residentId: number) {
    if (markingId !== null) return;
    const clearing = visit?.residentId === residentId;
    setMarkingId(residentId);
    const result = await setGuestVisit(eventId, plate, clearing ? null : residentId);
    setMarkingId(null);
    if (!result.ok) {
      toast.error(result.error ?? "הסימון נכשל");
      return;
    }
    toast.success(clearing ? "הסימון בוטל" : "סומן לאיזה דייר הגיע");
    onChanged();
  }

  async function clearOrphan() {
    if (markingId !== null) return;
    setMarkingId(-1);
    const result = await setGuestVisit(eventId, plate, null);
    setMarkingId(null);
    if (!result.ok) {
      toast.error(result.error ?? "הסימון נכשל");
      return;
    }
    onChanged();
  }

  const alreadyHost =
    !!resident && !!guest?.hosts.some((h) => h.residentId === resident.id);

  async function add() {
    if (!resident || pending) return;
    setPending(true);
    const result = await addGuestHost(plate, resident.id, guestName);
    setPending(false);
    if (!result.ok) {
      toast.error(result.error ?? "ההוספה נכשלה");
      return;
    }
    toast.success(
      `נוסף כאורח של ${resident.first_name} ${resident.last_name}`.trim()
    );
    setGuestName("");
    onChanged();
  }

  async function remove(residentId: number) {
    if (!guest || removingId !== null) return;
    setRemovingId(residentId);
    const result = await removeGuestHost(guest.id, residentId);
    setRemovingId(null);
    if (!result.ok) {
      toast.error(result.error ?? "ההסרה נכשלה");
      return;
    }
    toast.success("הדייר הוסר מהאורח");
    onChanged();
  }

  // Nothing to show or do: no plate, or an approved car that isn't a guest.
  // (An approved car that already IS a guest still shows, so a mistaken link
  // can be removed.)
  if (!plate || (addDisabledReason && !guest)) return null;

  return (
    <div className="mb-3 rounded-md border border-orange-200 bg-orange-50 px-3 py-2 text-xs dark:border-orange-900 dark:bg-orange-950/30">
      {guest && (
        <>
          <div className="flex items-start justify-between gap-2">
            <div className="font-semibold text-orange-700 dark:text-orange-300">
              אורח מזוהה: {guest.guestName || "אורח ידוע"}
            </div>
            <DeleteEventButton
              id={guest.id}
              action={forgetResidentGuest}
              successMessage="האורח הוסר מהזיהוי"
              confirmTitle="הסרת אורח מזוהה"
              confirmDescription={`להסיר את "${
                guest.guestName || "האורח"
              }" מזיהוי לוחית ${plate}? הרכב לא יזוהה אוטומטית יותר.`}
              ariaLabel="הסר אורח מזוהה"
              onDeleted={onChanged}
            />
          </div>
          {guest.hosts.length > 0 && (
            <div className="mt-1 opacity-60">לאיזה דייר הגיע? לחץ לסימון</div>
          )}
          {guest.hosts.length > 0 ? (
            <ul className="mt-1 space-y-1">
              {guest.hosts.map((h) => {
                const marked = visit?.residentId === h.residentId;
                return (
                <li
                  key={h.residentId}
                  className="flex items-center justify-between gap-2"
                >
                  <button
                    type="button"
                    onClick={() => mark(h.residentId)}
                    disabled={markingId !== null}
                    aria-pressed={marked}
                    title={marked ? "לחץ לביטול הסימון" : "סמן שהאורח הגיע לדייר זה"}
                    className={cn(
                      "flex flex-1 items-center gap-1.5 rounded px-1.5 py-1 text-start transition-colors disabled:opacity-60",
                      marked
                        ? "bg-emerald-500/15 font-semibold text-emerald-700 dark:text-emerald-300"
                        : "opacity-80 hover:bg-black/[0.05] dark:hover:bg-white/[0.06]"
                    )}
                  >
                    {markingId === h.residentId ? (
                      <Loader2 size={12} className="shrink-0 animate-spin" />
                    ) : marked ? (
                      <CircleCheck size={12} className="shrink-0" />
                    ) : (
                      <Circle size={12} className="shrink-0 opacity-50" />
                    )}
                    <span>
                      {h.apartmentNumber ? `דירה ${h.apartmentNumber} · ` : ""}
                      {h.residentName}
                      {marked && visit?.isDefault && (
                        <span className="ms-1 font-normal opacity-70">
                          (ברירת מחדל)
                        </span>
                      )}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => remove(h.residentId)}
                    disabled={removingId !== null}
                    aria-label={`הסר את ${h.residentName} מהאורח`}
                    title="הסר דייר"
                    className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded opacity-50 transition-opacity hover:bg-black/[0.06] hover:opacity-100 disabled:opacity-30 dark:hover:bg-white/[0.08]"
                  >
                    {removingId === h.residentId ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : (
                      <X size={12} />
                    )}
                  </button>
                </li>
                );
              })}
            </ul>
          ) : (
            <div className="mt-1 opacity-60">אין דייר מארח</div>
          )}
        </>
      )}

      {orphanVisit && (
        <div className="mt-1 flex items-center justify-between gap-2 rounded bg-emerald-500/15 px-1.5 py-1 font-semibold text-emerald-700 dark:text-emerald-300">
          <span className="flex items-center gap-1.5">
            <CircleCheck size={12} className="shrink-0" />
            הגיע אל:{" "}
            {orphanVisit.apartmentNumber ? `דירה ${orphanVisit.apartmentNumber} · ` : ""}
            {orphanVisit.residentName}
          </span>
          <button
            type="button"
            onClick={clearOrphan}
            disabled={markingId !== null}
            aria-label="בטל סימון"
            title="בטל סימון"
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded opacity-60 hover:opacity-100"
          >
            <X size={12} />
          </button>
        </div>
      )}

      {addDisabledReason ? (
        <div className="mt-2 border-t border-orange-200 pt-2 opacity-60 dark:border-orange-900">
          {addDisabledReason}
        </div>
      ) : (
      <div
        className={
          guest
            ? "mt-2 space-y-1.5 border-t border-orange-200 pt-2 dark:border-orange-900"
            : "space-y-1.5"
        }
      >
        {resident ? (
          <div className="opacity-80">
            דייר נבחר: דירה {resident.apartment_number} · {resident.first_name}{" "}
            {resident.last_name}
          </div>
        ) : (
          <div className="opacity-60">בחר דייר בתיבת החיפוש למעלה</div>
        )}
        {!guest && (
          <Input
            value={guestName}
            onChange={(e) => setGuestName(e.target.value)}
            placeholder="שם האורח (לא חובה)"
            className="h-8 text-xs"
          />
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={add}
          disabled={!resident || alreadyHost || pending}
          className="w-full"
        >
          {pending ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            <UserRoundPlus size={14} />
          )}
          {alreadyHost ? "כבר אורח של הדייר" : "הוסף כאורח"}
        </Button>
      </div>
      )}
    </div>
  );
}
