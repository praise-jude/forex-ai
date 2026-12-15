import { buildSmcScorecard, SCORECARD_MIN_TRADES, TEST_EXPECTATION_SMC } from "@/lib/market/londonScorecard";
import { tradeJournal } from "@/lib/market/tradeJournal";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The SMC scorecard (demo only: SMC never trades live through the dashboard switch).
export async function GET() {
  return Response.json({ ...buildSmcScorecard(tradeJournal.all(), Date.now()), test: TEST_EXPECTATION_SMC, minTrades: SCORECARD_MIN_TRADES });
}
