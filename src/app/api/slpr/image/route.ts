import { getCurrentUser } from "@/lib/auth";
import { getSlprRemoteUrl } from "@/lib/slpr-mysql";

export const dynamic = "force-dynamic";

function buildRemoteImageUrl(rawPath: string): string {
  const remoteUrl = getSlprRemoteUrl();
  if (!remoteUrl) throw new Error("SLPR remote URL is missing");

  const normalized = rawPath.trim().replaceAll("\\", "/");
  if (!normalized.startsWith("/SavedImages/")) {
    throw new Error("Unsupported SLPR image path");
  }

  const encodedPath = normalized
    .split("/")
    .map((part, index) => (index === 0 ? "" : encodeURIComponent(part)))
    .join("/");

  return new URL(encodedPath, remoteUrl.endsWith("/") ? remoteUrl : `${remoteUrl}/`).toString();
}

export async function GET(request: Request) {
  // /api is outside the proxy's login redirect — check the session here.
  if (!(await getCurrentUser())) return new Response("Unauthorized", { status: 401 });

  const url = new URL(request.url);
  const imagePath = url.searchParams.get("path");
  if (!imagePath) return new Response("Missing image path", { status: 400 });

  let remoteImageUrl: string;
  try {
    remoteImageUrl = buildRemoteImageUrl(imagePath);
  } catch (error) {
    return new Response(error instanceof Error ? error.message : "Invalid image path", {
      status: 400,
    });
  }

  const response = await fetch(remoteImageUrl, { cache: "no-store" });
  if (!response.ok) {
    // Mostly the "_plate" crop that older / no-match reads never had. Cache
    // the miss briefly so every remount doesn't re-ask the lobby PC.
    return new Response("SLPR image was not found", {
      status: response.status,
      headers: { "Cache-Control": "private, max-age=300" },
    });
  }

  // A saved LPR shot never changes once written (the path holds the plate and
  // timestamp), so the browser can keep it for good.
  return new Response(response.body, {
    headers: {
      "Content-Type": response.headers.get("Content-Type") || "image/jpeg",
      "Cache-Control": "private, max-age=31536000, immutable",
    },
  });
}

