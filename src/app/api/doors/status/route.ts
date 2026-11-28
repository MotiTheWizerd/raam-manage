import { getDoorHold, getEmergencyStatus } from "@/app/doors/actions";

export const dynamic = "force-dynamic";

// Read-only door state for the shell's 15 s pollers: ?door=<id> → that door's
// hold (the lobby button's indicator); no param → the emergency "all doors
// forced open" status. A GET, not a server action, so a slow door controller
// (8 s timeout + retry) can't hold up the tab's other actions. Both read one
// shared, briefly cached device tree (lib/doors.ts). The actions check the
// session and return { ok: false, error: "לא מחובר" } without one.
export async function GET(request: Request) {
  const door = new URL(request.url).searchParams.get("door");
  return Response.json(door ? await getDoorHold(door) : await getEmergencyStatus());
}
