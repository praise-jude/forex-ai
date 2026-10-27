export const runtime = "nodejs";

// Identifies the code currently being served, so an open dashboard tab can notice a new
// Railway deploy and reload itself (see components/AutoReloadOnDeploy.tsx). Keyed on the
// git commit rather than process start so the app's own self-restarts (same code) don't
// reload every open tab; the boot timestamp is only a fallback for local/non-Railway runs.
const BOOT_ID = String(Date.now());
const VERSION = process.env.RAILWAY_GIT_COMMIT_SHA ?? BOOT_ID;

export async function GET() {
  return Response.json({ version: VERSION }, { headers: { "Cache-Control": "no-store" } });
}
