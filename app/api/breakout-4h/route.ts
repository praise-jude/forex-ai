import { getBreakout4hOverride, setBreakout4hOverride } from "@/lib/market/breakout4hSetting";
import { isEngineOn } from "@/lib/market/signalVisibility";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Dashboard "4h breakout" switch (lib/market/breakout4hSetting.ts). Covers live and demo.
function snapshot() {
  return { enabled: isEngineOn("breakout_4h"), source: getBreakout4hOverride() === null ? "server" : "dashboard" };
}

export async function GET() {
  return Response.json(snapshot());
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { enabled?: unknown } | null;
  if (typeof body?.enabled !== "boolean") return Response.json({ error: "enabled must be true or false" }, { status: 400 });
  setBreakout4hOverride(body.enabled);
  return Response.json(snapshot());
}
