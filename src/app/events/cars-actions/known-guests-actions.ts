"use server";

import { getCurrentUser, isManager } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  DEFAULT_KNOWN_GUESTS_PAGE_SIZE,
  KNOWN_GUESTS_SELECT,
  linkGuestHost,
  loadGuestHosts,
} from "./resident-guests";
import type {
  ForgetGuestState,
  GuestHostResult,
  KnownGuestRow,
  PaginatedKnownGuests,
} from "./types";

/**
 * Add a hosting resident to a guest plate (the "הוסף כאורח" button in the cars
 * details panel). Creates the guest if the plate is new; a guest already known
 * keeps its name. Linking the same resident twice is a no-op.
 */
export async function addGuestHost(
  carPlate: string,
  residentId: number,
  guestName: string = ""
): Promise<GuestHostResult> {
  if (!(await getCurrentUser())) return { ok: false, error: "אין הרשאה" };
  if (!Number.isInteger(residentId)) return { ok: false, error: "דייר לא חוקי" };

  try {
    const id = linkGuestHost(residentId, carPlate, guestName.trim());
    if (id === null) return { ok: false, error: "מספר רישוי לא חוקי" };
  } catch (e) {
    if ((e as { code?: string }).code === "SQLITE_CONSTRAINT_FOREIGNKEY") {
      return { ok: false, error: "דייר לא חוקי" };
    }
    throw e;
  }
  return { ok: true };
}

/**
 * Mark which host a guest came to on one car entry (`eventId` = the SLPR log
 * ID). Name + apartment are snapshotted. Pass `residentId = null` to clear.
 */
export async function setGuestVisit(
  eventId: number,
  carPlate: string,
  residentId: number | null
): Promise<GuestHostResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, error: "אין הרשאה" };
  if (!Number.isInteger(eventId) || eventId <= 0) {
    return { ok: false, error: "אירוע לא חוקי" };
  }

  if (residentId === null) {
    db.prepare(`DELETE FROM guest_visits WHERE slpr_event_id = ?`).run(eventId);
    return { ok: true };
  }

  const resident = db
    .prepare(
      `SELECT r.first_name || ' ' || r.last_name AS name, a.number AS apartment
       FROM residents r
       LEFT JOIN apartments a ON a.id = r.apartment_id
       WHERE r.id = ?`
    )
    .get(residentId) as { name: string; apartment: string | null } | undefined;
  if (!resident) return { ok: false, error: "דייר לא חוקי" };

  db.prepare(
    `INSERT INTO guest_visits
       (slpr_event_id, car_plate, resident_id, resident_name, apartment_number, lobbyist_name)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (slpr_event_id) DO UPDATE SET
       resident_id      = excluded.resident_id,
       resident_name    = excluded.resident_name,
       apartment_number = excluded.apartment_number,
       lobbyist_name    = excluded.lobbyist_name,
       is_default       = 0,
       created_at       = CURRENT_TIMESTAMP`
  ).run(
    eventId,
    carPlate.trim(),
    residentId,
    resident.name.trim(),
    resident.apartment,
    user.lobbyist_name?.trim() ?? ""
  );
  return { ok: true };
}

/** Unlink one hosting resident from a guest. The guest itself stays known. */
export async function removeGuestHost(
  guestId: number,
  residentId: number
): Promise<GuestHostResult> {
  if (!(await getCurrentUser())) return { ok: false, error: "אין הרשאה" };

  const result = db
    .prepare(
      `DELETE FROM resident_guest_hosts WHERE guest_id = ? AND resident_id = ?`
    )
    .run(guestId, residentId);
  if (result.changes === 0) return { ok: false, error: "הרישום לא נמצא" };

  db.prepare(
    `UPDATE resident_guests SET updated_at = CURRENT_TIMESTAMP WHERE id = ?`
  ).run(guestId);
  return { ok: true };
}

/** Remove a learned guest so its plate stops being recognized. */
export async function forgetResidentGuest(
  _prev: ForgetGuestState,
  formData: FormData
): Promise<ForgetGuestState> {
  const id = parseInt(String(formData.get("id") ?? "").trim(), 10);
  if (Number.isNaN(id)) return { error: "מזהה לא חוקי", errorAt: Date.now() };

  const result = db
    .prepare("DELETE FROM resident_guests WHERE id = ?")
    .run(id);
  if (result.changes === 0) {
    return { error: "הרישום לא נמצא", errorAt: Date.now() };
  }

  return { submittedAt: Date.now() };
}

/**
 * Paginated list of the guest plates we've learned (the "אורחים מוכרים" tab).
 * An optional query filters by guest name / plate / apartment / hosting
 * resident and is applied to BOTH the count and the page — so the lobbyist
 * pages through ALL matches from the full history, never a capped slice.
 */
export async function getKnownGuestsPage(
  page: number = 1,
  pageSize: number = DEFAULT_KNOWN_GUESTS_PAGE_SIZE,
  rawQuery: string = ""
): Promise<PaginatedKnownGuests> {
  const safePageSize = Math.max(1, Math.min(100, Math.floor(pageSize)));
  const requestedPage = Math.max(1, Math.floor(page));

  const q = rawQuery.trim();
  const like = `%${q}%`;
  const where = q
    ? `WHERE rg.guest_name LIKE ?
          OR rg.car_plate LIKE ?
          OR EXISTS (
            SELECT 1 FROM resident_guest_hosts h
            JOIN residents r       ON r.id = h.resident_id
            LEFT JOIN apartments a ON a.id = r.apartment_id
            WHERE h.guest_id = rg.id
              AND (a.number LIKE ? OR (r.first_name || ' ' || r.last_name) LIKE ?)
          )`
    : "";
  const whereParams = q ? [like, like, like, like] : [];

  const total = (
    db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM resident_guests rg
         ${where}`
      )
      .get(...whereParams) as { count: number }
  ).count;

  const totalPages = Math.max(1, Math.ceil(total / safePageSize));
  const safePage = Math.min(requestedPage, totalPages);
  const offset = (safePage - 1) * safePageSize;

  const rows = db
    .prepare(
      `${KNOWN_GUESTS_SELECT}
       ${where}
       ORDER BY rg.updated_at DESC, rg.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...whereParams, safePageSize, offset) as Omit<KnownGuestRow, "hosts">[];

  const hostsById = loadGuestHosts(rows.map((row) => row.id));
  const withHosts: KnownGuestRow[] = rows.map((row) => ({
    ...row,
    hosts: hostsById.get(row.id) ?? [],
  }));

  return { rows: withHosts, page: safePage, pageSize: safePageSize, total, totalPages };
}

/**
 * Toggle whether an approved guest's car auto-opens the gate on arrival.
 * Manager-only — it grants a plate hands-free entry to the building.
 */
export async function setGuestAutoOpen(
  id: number,
  value: boolean
): Promise<{ ok: boolean; error?: string }> {
  if (!(await isManager())) return { ok: false, error: "אין הרשאה" };

  const result = db
    .prepare(
      `UPDATE resident_guests
       SET auto_open = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    )
    .run(value ? 1 : 0, id);

  if (result.changes === 0) return { ok: false, error: "הרישום לא נמצא" };
  return { ok: true };
}
