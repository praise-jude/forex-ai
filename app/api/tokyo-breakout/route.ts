import { loadExecutionConfig } from "@/lib/market/executionConfig";
import { getTokyoOverride, setTokyoOverride } from "@/lib/market/tokyoSetting";

export const runtime = "nodejs";

// Dashboard / mobile "Tokyo breakout" switch (lib/market/tokyoSetting.ts). Takes effect on the
// next 15m bar -- no restart.
function snapshot() {
  const config = loadExecutionConfig("live");
  return {
    enabled: config.autopilotSources.includes("tokyo_breakout"),
    riskPerTradePct: config.tokyoRiskPerTradePct,
    source: getTokyoOverride() === null ? "railway" : "dashboard",
  };
}

export async function GET() {
  return Response.json(snapshot());
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { enabled?: unknown } | null;
  if (typeof body?.enabled !== "boolean") return Response.json({ error: "enabled must be true or false" }, { status: 400 });
  setTokyoOverride(body.enabled);
  return Response.json(snapshot());
}
