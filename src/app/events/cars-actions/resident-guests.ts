/**
 * The local `resident_guests` data layer — our own SQLite memory of guest
 * plates we've learned. Kept separate from the SLPR (external camera) reads:
 * the SLPR side never joins to SQLite, it matches in the application layer via
 * `matchKnownGuests`.
 *
 * A guest plate can visit several residents: the hosts live in
 * `resident_guest_hosts`. `resident_guests.resident_id` is legacy and unread.
 *
 * Plain module (NOT "use server") so the synchronous `matchKnownGuests` helper
 * and the shared SELECT consts can be imported by the SLPR read actions.
 */

import { db } from "@/lib/db";
import { normalizePlate } from "@/lib/plate";
import type { GuestHost, GuestVisit, RecognizedGuest } from "./types";

/** The marked host per SLPR entry id, for the entries that have one. */
export function loadGuestVisits(eventIds: number[]): Map<number, GuestVisit> {
  const map = new Map<number, GuestVisit>();
  const ids = eventIds.filter((id) => id > 0);
  if (ids.length === 0) return map;

  const placeholders = ids.map(() => "?").join(", ");
  const rows = db
    .prepare(
      `SELECT slpr_event_id    AS eventId,
              resident_id      AS residentId,
              resident_name    AS residentName,
              apartment_number AS apartmentNumber,
              is_default       AS isDefault
       FROM guest_visits
       WHERE slpr_event_id IN (${placeholders})`
    )
    .all(...ids) as (Omit<GuestVisit, "isDefault"> & {
    eventId: number;
    isDefault: number;
  })[];

  for (const { eventId, isDefault, ...visit } of rows) {
    map.set(eventId, { ...visit, isDefault: isDefault === 1 });
  }
  return map;
}

/**
 * On a guest car's arrival, mark the entry as visiting its FIRST host (oldest
 * link) by default, with a name snapshot. Never overwrites an existing mark and
 * does nothing for unknown plates or guests without hosts.
 */
export function markDefaultGuestVisit(eventId: number, carPlate: string): void {
  const plateKey = normalizePlate(carPlate);
  if (!plateKey || eventId <= 0) return;

  db.prepare(
    `INSERT OR IGNORE INTO guest_visits
       (slpr_event_id, car_plate, resident_id, resident_name, apartment_number,
        is_default)
     SELECT ?, ?, r.id, r.first_name || ' ' || r.last_name, a.number, 1
     FROM resident_guests rg
     JOIN resident_guest_hosts h ON h.guest_id = rg.id
     JOIN residents r            ON r.id = h.resident_id
     LEFT JOIN apartments a      ON a.id = r.apartment_id
     WHERE rg.plate_key = ?
     ORDER BY h.id ASC
     LIMIT 1`
  ).run(eventId, carPlate.trim(), plateKey);
}

type ResidentGuestLookupRow = {
  id: number;
  plate_key: string;
  guest_name: string | null;
};

type HostRow = GuestHost & { guestId: number };

/** Hosts for a set of guest ids, oldest link first, grouped by guest id. */
export function loadGuestHosts(guestIds: number[]): Map<number, GuestHost[]> {
  const map = new Map<number, GuestHost[]>();
  if (guestIds.length === 0) return map;

  const placeholders = guestIds.map(() => "?").join(", ");
  const rows = db
    .prepare(
      `SELECT
         h.guest_id                         AS guestId,
         r.id                               AS residentId,
         r.first_name || ' ' || r.last_name AS residentName,
         a.id                               AS apartmentId,
         a.number                           AS apartmentNumber
       FROM resident_guest_hosts h
       JOIN residents r       ON r.id = h.resident_id
       LEFT JOIN apartments a ON a.id = r.apartment_id
       WHERE h.guest_id IN (${placeholders})
       ORDER BY h.id ASC`
    )
    .all(...guestIds) as HostRow[];

  for (const { guestId, ...host } of rows) {
    const list = map.get(guestId) ?? [];
    list.push(host);
    map.set(guestId, list);
  }
  return map;
}

/** One-line summaries of a host list, for compact displays. */
export function summarizeHosts(hosts: GuestHost[]): {
  residentName: string | null;
  apartmentNumber: string | null;
} {
  const apartments = Array.from(
    new Set(hosts.map((h) => h.apartmentNumber).filter((n): n is string => !!n))
  );
  return {
    residentName: hosts.map((h) => h.residentName).join(", ") || null,
    apartmentNumber: apartments.join(", ") || null,
  };
}

/**
 * Application-level "join" between the external SLPR camera rows and our local
 * resident_guests memory: look up each plate's normalized key and attach the
 * matching guest, if we've learned it before.
 */
export function matchKnownGuests(
  plates: string[]
): Map<string, RecognizedGuest> {
  const keys = Array.from(
    new Set(plates.map(normalizePlate).filter((key) => key.length > 0))
  );
  if (keys.length === 0) return new Map();

  const placeholders = keys.map(() => "?").join(", ");
  const rows = db
    .prepare(
      `SELECT rg.id, rg.plate_key, rg.guest_name
       FROM resident_guests rg
       WHERE rg.plate_key IN (${placeholders})`
    )
    .all(...keys) as ResidentGuestLookupRow[];

  const hostsById = loadGuestHosts(rows.map((row) => row.id));

  const map = new Map<string, RecognizedGuest>();
  for (const row of rows) {
    const hosts = hostsById.get(row.id) ?? [];
    map.set(row.plate_key, {
      id: row.id,
      guestName: row.guest_name?.trim() || null,
      hosts,
      ...summarizeHosts(hosts),
    });
  }
  return map;
}

/**
 * Link a plate to a hosting resident, creating the guest on first sight. An
 * existing guest keeps its name unless it had none. Returns the guest id, or
 * null for an empty plate.
 */
export function linkGuestHost(
  residentId: number,
  carPlate: string,
  guestName: string
): number | null {
  const plateKey = normalizePlate(carPlate);
  if (!plateKey) return null;

  return db.transaction(() => {
    db.prepare(
      `INSERT OR IGNORE INTO resident_guests
         (plate_key, car_plate, guest_name, resident_id, apartment_id)
       VALUES (?, ?, ?, ?, (SELECT apartment_id FROM residents WHERE id = ?))`
    ).run(plateKey, carPlate.trim(), guestName, residentId, residentId);

    const guest = db
      .prepare(`SELECT id, guest_name FROM resident_guests WHERE plate_key = ?`)
      .get(plateKey) as { id: number; guest_name: string };

    if (!guest.guest_name.trim() && guestName) {
      db.prepare(
        `UPDATE resident_guests SET guest_name = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      ).run(guestName, guest.id);
    }

    const linked = db
      .prepare(
        `INSERT OR IGNORE INTO resident_guest_hosts (guest_id, resident_id)
         VALUES (?, ?)`
      )
      .run(guest.id, residentId);
    if (linked.changes > 0) {
      db.prepare(
        `UPDATE resident_guests SET updated_at = CURRENT_TIMESTAMP WHERE id = ?`
      ).run(guest.id);
    }
    return guest.id;
  })();
}

/** Shared SELECT for the "known guests" management list (page + search). */
export const KNOWN_GUESTS_SELECT = `
  SELECT
    rg.id,
    rg.car_plate                          AS carPlate,
    rg.guest_name                         AS guestName,
    rg.auto_open                          AS autoOpen,
    rg.created_at                         AS createdAt,
    rg.updated_at                         AS updatedAt
  FROM resident_guests rg
`;

export const DEFAULT_KNOWN_GUESTS_PAGE_SIZE = 10;
