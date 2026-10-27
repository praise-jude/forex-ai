import { latestAndroidRelease } from "@/lib/mobileRelease";

export const runtime = "nodejs";

// Lets forex-ai-mobile compare its own installed versionCode against the newest APK and
// show an "update available" banner (see its UpdateAvailableBanner). Same result shape
// /download renders from.
export async function GET() {
  return Response.json(await latestAndroidRelease(), { headers: { "Cache-Control": "no-store" } });
}
