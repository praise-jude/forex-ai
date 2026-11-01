import { liveMarketSigns } from "@/lib/market/marketSignsLive";
import { PAIRS, type Pair } from "@/lib/market/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The Market signs check beside the manual trade form, web and forex-ai-mobile (marketSigns.ts).
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const pair = searchParams.get("pair");
  const direction = searchParams.get("direction");
  if (!PAIRS.includes(pair as Pair) || (direction !== "long" && direction !== "short")) {
    return Response.json({ error: "invalid_request" }, { status: 400 });
  }
  return Response.json(liveMarketSigns(pair as Pair, direction));
}
