import { PAIRS, type Pair, type Timeframe } from "@/lib/market/types";
import { candleStore } from "@/lib/market/candleStore";
import { withLiveTick } from "@/lib/market/liveCandle";
import { priceStore } from "@/lib/market/priceStore";

export const runtime = "nodejs";

// Real, confirmed bug (2026-09-19): this whitelist was never updated when "Check a
// pair" gained 4h/1d as selectable analysis timeframes (see
// app/api/signals/analyze/route.ts's own ANALYZABLE_TIMEFRAMES) -- PriceChart.tsx
// fetches from this exact route for its candle data regardless of which timeframe
// selector triggered the change, so selecting 4h/1d correctly ran a real analysis but
// left the chart itself unable to load any candles for it at all.
const TIMEFRAMES: Timeframe[] = ["5m", "15m", "30m", "1h", "4h", "1d"];

function isPair(value: string | null): value is Pair {
  return PAIRS.includes(value as Pair);
}

function isTimeframe(value: string | null): value is Timeframe {
  return TIMEFRAMES.includes(value as Timeframe);
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const pair = searchParams.get("pair");
  const timeframe = searchParams.get("timeframe");

  if (!isPair(pair)) {
    return Response.json({ error: `pair must be one of ${PAIRS.join(", ")}` }, { status: 400 });
  }
  if (!isTimeframe(timeframe)) {
    return Response.json({ error: `timeframe must be one of ${TIMEFRAMES.join(", ")}` }, { status: 400 });
  }

  // The latest quote keeps the chart on the clock for clients that poll here (forex-ai-mobile).
  return Response.json({ pair, timeframe, candles: withLiveTick(candleStore.get(pair, timeframe), timeframe, priceStore.get(pair)) });
}
