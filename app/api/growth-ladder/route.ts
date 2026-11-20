import { loadExecutionConfig } from "@/lib/market/executionConfig";
import { growthLadder, LEVEL1_TRADES } from "@/lib/market/growthLadder";
import { getGrowthLadderOverride, setGrowthLadderOverride } from "@/lib/market/growthLadderSetting";
import { tradeJournal } from "@/lib/market/tradeJournal";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Dashboard / mobile "Growth ladder" switch and status (lib/market/growthLadder.ts). The status is
// computed whether or not the ladder is on, so the operator can see where it WOULD stand before
// turning it on. Takes effect on the next trade -- no restart.
function snapshot() {
  const config = loadExecutionConfig("live");
  const ladder = growthLadder(tradeJournal.live(), config.riskPerTradePct, config.growthLadderMaxRiskPct);
  return {
    enabled: config.growthLadderEnabled,
    source: getGrowthLadderOverride() === null ? "railway" : "dashboard",
    baseRiskPct: config.riskPerTradePct,
    maxRiskPct: config.growthLadderMaxRiskPct,
    level: ladder.level,
    /** What the next London trade would risk if the ladder is on; equals the base while it is off. */
    riskPct: config.growthLadderEnabled ? ladder.riskPct : config.riskPerTradePct,
    wouldRiskPct: ladder.riskPct,
    trades: ladder.trades,
    tradesNeeded: LEVEL1_TRADES,
    drawdownR: ladder.drawdownR,
    reason: ladder.reason,
  };
}

export async function GET() {
  return Response.json(snapshot());
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { enabled?: unknown } | null;
  if (typeof body?.enabled !== "boolean") return Response.json({ error: "enabled must be true or false" }, { status: 400 });
  setGrowthLadderOverride(body.enabled);
  return Response.json(snapshot());
}
