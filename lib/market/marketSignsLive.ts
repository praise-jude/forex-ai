import { candleStore } from "./candleStore";
import { calculateAdx } from "./indicators/adx";
import { calculateAtr } from "./indicators/atr";
import { emaTrendDirection } from "./indicators/emaTrend";
import { detectMarketRegime } from "./marketRegime";
import { buildMarketSigns } from "./marketSigns";
import { checkNews } from "./newsFilter";
import { TIMEFRAME_MS } from "./timeframes";
import type { Pair } from "./types";

/** A pair's market type (15m regime) and 1h/4h/1d trend from the live candles, the same
 * reads the engines use. Needs no engine running: the dashboard's Market type panel
 * (2026-11-09) shows it for every pair now that SMC's prediction card is hidden. */
export function liveMarketType(pair: Pair, now = Date.now()) {
  const candles = candleStore.get(pair, "15m").filter((c) => c.time + TIMEFRAME_MS["15m"] <= now);
  const last = candles[candles.length - 1];
  const regime = last ? detectMarketRegime(candles, calculateAdx(candles), calculateAtr(candles), checkNews(pair, last.time)) : null;
  const trends = {
    h1: emaTrendDirection(candleStore.get(pair, "1h")),
    h4: emaTrendDirection(candleStore.get(pair, "4h")),
    d1: emaTrendDirection(candleStore.get(pair, "1d")),
  };
  return { pair, regime, trends, candles };
}

/** Market signs from the live candles. Shared by the dashboard route and JUDE's
 * get_market_signs tool so they can never disagree. */
export function liveMarketSigns(pair: Pair, direction: "long" | "short") {
  const now = Date.now();
  const { candles, trends, regime } = liveMarketType(pair, now);
  return { pair, direction, ...buildMarketSigns({ direction, candles, trends, regime, now }) };
}
