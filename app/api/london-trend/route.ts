import { getLondonTrendOverride, isLondonTrendFilterOn, setLondonTrendOverride } from "@/lib/market/londonTrendSetting";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Dashboard "Trend filter" switch (lib/market/londonTrend.ts). Covers live and demo, takes effect on
// the next 15m bar, no restart.
function snapshot() {
  return { enabled: isLondonTrendFilterOn(), source: getLondonTrendOverride() === null ? "server" : "dashboard" };
}

export async function GET() {
  return Response.json(snapshot());
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { enabled?: unknown } | null;
  if (typeof body?.enabled !== "boolean") return Response.json({ error: "enabled must be true or false" }, { status: 400 });
  setLondonTrendOverride(body.enabled);
  return Response.json(snapshot());
}
