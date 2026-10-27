import { latestAndroidRelease } from "@/lib/mobileRelease";

export const runtime = "nodejs";

// The long-standing install link (it used to serve a committed public/forex-ai.apk that
// went stale). Now always redirects to the newest EAS build, so the same link keeps
// working for every future release; falls back to the /download page, which explains
// what's wrong, when there's nothing to redirect to. That fallback is a relative
// Location on purpose: behind Railway's proxy request.url is the container's own
// localhost:8080, so an absolute URL built from it sent phones to localhost.
export async function GET() {
  const result = await latestAndroidRelease();
  return new Response(null, { status: 302, headers: { Location: result.ok ? result.release.url : "/download" } });
}
