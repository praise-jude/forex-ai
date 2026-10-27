import { latestAndroidRelease } from "@/lib/mobileRelease";

export const runtime = "nodejs";

// The long-standing install link (it used to serve a committed public/forex-ai.apk that
// went stale). Now always redirects to the newest EAS build, so the same link keeps
// working for every future release; falls back to the /download page, which explains
// what's wrong, when there's nothing to redirect to.
export async function GET(request: Request) {
  const result = await latestAndroidRelease();
  const target = result.ok ? result.release.url : new URL("/download", request.url).toString();
  return Response.redirect(target, 302);
}
