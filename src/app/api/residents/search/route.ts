import { searchResidents } from "@/app/renters/actions";
import { getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

// The global top search box. A plain GET on purpose, NOT a server action:
// Next runs one tab's server actions one at a time, so as an action the search
// queued behind the background pollers (new-car / doors) and froze for seconds
// whenever SLPR or the door controller was slow at busy hours.
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });

  const q = new URL(request.url).searchParams.get("q") ?? "";
  return Response.json(await searchResidents(q));
}
