import { getLatestCarEvent } from "@/app/events/cars-actions";
import { getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

// The newest gate-camera read, for the global "new car" popup (every page,
// every 5 s). A GET, not a server action: actions from one tab run one at a
// time, so a slow SLPR read here used to hold up everything else in the tab.
export async function GET() {
  if (!(await getCurrentUser())) return new Response("Unauthorized", { status: 401 });
  return Response.json(await getLatestCarEvent());
}
