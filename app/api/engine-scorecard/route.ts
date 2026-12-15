import { buildEngineScorecard, SCORECARD_MIN_TRADES, TEST_EXPECTATION_ENGINE } from "@/lib/market/londonScorecard";
import { isSwitchableEngine } from "@/lib/market/engineSwitchSetting";
import { isEngineOn } from "@/lib/market/signalVisibility";
import { tradeJournal } from "@/lib/market/tradeJournal";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The scorecard for SMC, Range or Trend: ?engine=smc|mean_reversion|trend_continuation&account=demo|live.
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const engine = params.get("engine");
  if (!isSwitchableEngine(engine)) return Response.json({ error: "unknown engine" }, { status: 400 });
  const account = params.get("account") === "demo" ? "demo" : "live";
  const entries = account === "demo" ? tradeJournal.all() : tradeJournal.live();
  return Response.json({ ...buildEngineScorecard(entries, Date.now(), account, engine), test: TEST_EXPECTATION_ENGINE, minTrades: SCORECARD_MIN_TRADES, engineOn: isEngineOn(engine) });
}
