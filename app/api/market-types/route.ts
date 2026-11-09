import { liveMarketType } from "@/lib/market/marketSignsLive";
import { PAIRS } from "@/lib/market/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Every pair's market type and trend, for the Market type panel (web and forex-ai-mobile).
export async function GET() {
  const now = Date.now();
  return Response.json({
    pairs: PAIRS.map((pair) => {
      const { regime, trends } = liveMarketType(pair, now);
      return { pair, regime, trends };
    }),
  });
}
