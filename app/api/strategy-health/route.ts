import { buildStrategyHealth, HEALTH_MIN_TRADES, HEALTH_WINDOW } from "@/lib/market/strategyHealth";
import { tradeJournal } from "@/lib/market/tradeJournal";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// How each engine is doing over its last trades (warn only, never pauses): ?account=demo|live
export async function GET(request: Request) {
  const account = new URL(request.url).searchParams.get("account") === "demo" ? "demo" : "live";
  return Response.json({ account, window: HEALTH_WINDOW, minTrades: HEALTH_MIN_TRADES, engines: buildStrategyHealth(tradeJournal.all(), account) });
}
