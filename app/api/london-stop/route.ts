import { loadExecutionConfig } from "@/lib/market/executionConfig";
import { LONDON_WIDER_STOP_MULTIPLE } from "@/lib/market/londonStop";
import { getLondonStopOverride, setLondonStopOverride } from "@/lib/market/londonStopSetting";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Dashboard / mobile "Wider stop" switch (lib/market/londonStop.ts). Takes effect on the next 15m bar
// -- no restart. OFF by default.
function snapshot() {
  const config = loadExecutionConfig("live");
  return {
    enabled: config.londonStopMultiple > 1,
    multiple: LONDON_WIDER_STOP_MULTIPLE,
    source: getLondonStopOverride() === null ? "railway" : "dashboard",
  };
}

export async function GET() {
  return Response.json(snapshot());
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { enabled?: unknown } | null;
  if (typeof body?.enabled !== "boolean") return Response.json({ error: "enabled must be true or false" }, { status: 400 });
  setLondonStopOverride(body.enabled);
  return Response.json(snapshot());
}
