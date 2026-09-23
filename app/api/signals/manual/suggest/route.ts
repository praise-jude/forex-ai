import { PAIRS, type Pair } from "@/lib/market/types";
import { candleStore } from "@/lib/market/candleStore";
import { priceStore } from "@/lib/market/priceStore";
import { predictionStore } from "@/lib/market/predictionStore";
import { suggestManualTradeLevels } from "@/lib/market/manualTradeSuggestion";
import { currentManualSignal } from "@/lib/market/manualConfidenceCheck";

export const runtime = "nodejs";

const SUGGEST_TIMEFRAME = "15m" as const;

function isPair(value: unknown): value is Pair {
  return typeof value === "string" && PAIRS.includes(value as Pair);
}

/**
 * Auto-suggests a stop-loss/take-profit for the Manual Trade panel, from this pair's own
 * recent volatility (see manualTradeSuggestion.ts) -- so picking a pair and direction is
 * enough to get a real, non-arbitrary starting point instead of the operator having to
 * read the chart and type numbers out of thin air. Always just a pre-fill: the client
 * still shows both fields as ordinary editable inputs, and nothing here ever places or
 * registers a trade.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const pair = searchParams.get("pair");
  const direction = searchParams.get("direction");

  if (!isPair(pair)) {
    return Response.json({ error: `pair must be one of ${PAIRS.join(", ")}` }, { status: 400 });
  }
  if (direction !== "long" && direction !== "short") {
    return Response.json({ error: 'direction must be "long" or "short"' }, { status: 400 });
  }

  const price = priceStore.get(pair);
  if (!price) {
    return Response.json({ error: "no live price available for this pair yet" }, { status: 400 });
  }
  const entry = direction === "long" ? price.ask : price.bid;

  // Real, currently-live qualifying signal for this exact pair/direction (see
  // manualConfidenceCheck.ts's own doc comment) -- its confidence is shown so the
  // operator has a genuine number before submitting. Purely informational (operator
  // request, 2026-09-23: manual trading is the operator's own discretionary call, not
  // gated on this number -- MIN_CONFIDENCE_TO_PLACE_MANUAL no longer blocks the manual
  // POST route). Its structure-anchored stopLoss/takeProfit are still used as the
  // suggested levels below in place of a generic ATR guess when available -- real
  // numbers from the same engine that found the setup, not invented ones. Null means no
  // engine currently has a qualifying signal in this direction (the operator can still
  // place the trade -- the suggestion just falls back to the ATR estimate).
  const liveSignal = currentManualSignal(pair, direction);
  const confidence = liveSignal?.confidence ?? null;

  const candles = candleStore.get(pair, SUGGEST_TIMEFRAME);
  const atrSuggestion = suggestManualTradeLevels(candles, direction, entry);
  const suggestion = liveSignal
    ? { stopLoss: liveSignal.stopLoss, takeProfit: liveSignal.takeProfit }
    : atrSuggestion;
  if (!suggestion) {
    return Response.json({ error: "not enough candle history yet to suggest levels" }, { status: 400 });
  }
  const suggestionSource = liveSignal ? "structure" : "atr";

  // Real, informational only -- the operator's own journal shows this pair/regime's
  // actual historical track record (see ManualTradeWidget's own range-regime warning),
  // never a block on placing the trade. Absent (undefined) is honest when no SMC
  // evaluation has run yet for this pair -- never guessed.
  const regime = predictionStore.get(pair, SUGGEST_TIMEFRAME, "smc")?.regime;

  return Response.json({ entry, regime, confidence, suggestionSource, ...suggestion });
}
