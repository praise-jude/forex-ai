import { buildLondonScorecard, SCORECARD_MIN_TRADES, TEST_EXPECTATION } from "@/lib/market/londonScorecard";
import { tradeJournal } from "@/lib/market/tradeJournal";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The London breakout scorecard card for the dashboard and forex-ai-mobile (londonScorecard.ts).
// ?account=demo scores the demo account's own London trades; the default is the real-money view.
export async function GET(request: Request) {
  const account = new URL(request.url).searchParams.get("account") === "demo" ? "demo" : "live";
  const entries = account === "demo" ? tradeJournal.all() : tradeJournal.live();
  return Response.json({ ...buildLondonScorecard(entries, Date.now(), account), test: TEST_EXPECTATION, minTrades: SCORECARD_MIN_TRADES });
}
