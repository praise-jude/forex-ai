import { positionStore } from "@/lib/market/positionStore";
import { tradeJournal } from "@/lib/market/tradeJournal";
import { buildTradingHabits } from "@/lib/market/tradingHabits";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// My habits for the dashboard and forex-ai-mobile (tradingHabits.ts).
export async function GET() {
  return Response.json(buildTradingHabits(tradeJournal.all(), positionStore.all(), Date.now()));
}
