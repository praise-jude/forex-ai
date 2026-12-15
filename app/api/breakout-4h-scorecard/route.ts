import { buildBreakout4hScorecard, SCORECARD_MIN_TRADES, TEST_EXPECTATION_4H } from "@/lib/market/londonScorecard";
import { tradeJournal } from "@/lib/market/tradeJournal";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The 4h breakout scorecard card for the dashboard and forex-ai-mobile. ?account=demo scores the demo
// account's own 4h trades; the default is the real-money view.
export async function GET(request: Request) {
  const account = new URL(request.url).searchParams.get("account") === "demo" ? "demo" : "live";
  const entries = account === "demo" ? tradeJournal.all() : tradeJournal.live();
  return Response.json({ ...buildBreakout4hScorecard(entries, Date.now(), account), test: TEST_EXPECTATION_4H, minTrades: SCORECARD_MIN_TRADES });
}
