import { loadExecutionConfig } from "@/lib/market/executionConfig";
import { getRiskPctOverride, RISK_PCT_MAX, RISK_PCT_MIN, RISK_PCT_STEP, setRiskPctOverride } from "@/lib/market/riskSetting";

export const runtime = "nodejs";

// Dashboard / mobile "Risk per trade" control (lib/market/riskSetting.ts). Takes effect on
// the next trade -- no restart.
function snapshot() {
  return {
    riskPerTradePct: loadExecutionConfig("live").riskPerTradePct,
    source: getRiskPctOverride() === null ? "railway" : "dashboard",
    min: RISK_PCT_MIN,
    max: RISK_PCT_MAX,
    step: RISK_PCT_STEP,
  };
}

export async function GET() {
  return Response.json(snapshot());
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { riskPerTradePct?: unknown } | null;
  if (typeof body?.riskPerTradePct !== "number" || setRiskPctOverride(body.riskPerTradePct) === null) {
    return Response.json({ error: `riskPerTradePct must be a number between ${RISK_PCT_MIN} and ${RISK_PCT_MAX}` }, { status: 400 });
  }
  return Response.json(snapshot());
}
