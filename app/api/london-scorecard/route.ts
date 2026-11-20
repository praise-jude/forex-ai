import { buildLondonScorecard, SCORECARD_MIN_TRADES, TEST_EXPECTATION } from "@/lib/market/londonScorecard";
import { tradeJournal } from "@/lib/market/tradeJournal";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The London breakout scorecard card for the dashboard and forex-ai-mobile (londonScorecard.ts).
export async function GET() {
  return Response.json({ ...buildLondonScorecard(tradeJournal.live(), Date.now()), test: TEST_EXPECTATION, minTrades: SCORECARD_MIN_TRADES });
}
