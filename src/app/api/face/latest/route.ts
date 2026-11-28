import { getLatestFaceEvent } from "@/app/settings/face-actions";

export const dynamic = "force-dynamic";

// The newest recognized entry, for the global "X נכנס ללובי" popup. A GET so it
// never queues behind (or in front of) the tab's server actions. Returns null
// when not signed in (getLatestFaceEvent checks the session).
export async function GET() {
  return Response.json(await getLatestFaceEvent());
}
