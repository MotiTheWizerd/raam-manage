import { getRecentCarEvents } from "@/app/events/cars-actions";
import { getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

// The cars tab's live feed (recent gate-camera reads with guest / owner / visit
// info). A GET so the 10 s refresh stays out of the tab's server-action queue.
export async function GET(request: Request) {
  if (!(await getCurrentUser())) return new Response("Unauthorized", { status: 401 });
  const days = Number(new URL(request.url).searchParams.get("days") ?? 3) || 3;
  return Response.json(await getRecentCarEvents(days));
}
