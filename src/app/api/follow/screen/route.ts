import { getFollowScreen } from "@/app/follow/actions";

export const dynamic = "force-dynamic";

// Is the follow wall up on the camera computer's screen (and where)? Polled by
// the dock's camera button every 15 s. A GET so it stays out of the tab's
// server-action queue. null when not signed in.
export async function GET() {
  return Response.json(await getFollowScreen());
}
