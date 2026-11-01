import { candleStore } from "./candleStore";
import { calculateAdx } from "./indicators/adx";
import { calculateAtr } from "./indicators/atr";
import { emaTrendDirection } from "./indicators/emaTrend";
import { detectMarketRegime } from "./marketRegime";
import { buildMarketSigns } from "./marketSigns";
import { checkNews } from "./newsFilter";
import { TIMEFRAME_MS } from "./timeframes";
import type { Pair } from "./types";

/** Market signs from the live candles, the same reads the engines use. Shared by the
 * dashboard route and JUDE's get_market_signs tool so they can never disagree. */
export function liveMarketSigns(pair: Pair, direction: "long" | "short") {
  const now = Date.now();
  const candles = candleStore.get(pair, "15m").filter((c) => c.time + TIMEFRAME_MS["15m"] <= now);
  const last = candles[candles.length - 1];
  const regime = last ? detectMarketRegime(candles, calculateAdx(candles), calculateAtr(candles), checkNews(pair, last.time)) : null;
  const trends = {
    h1: emaTrendDirection(candleStore.get(pair, "1h")),
    h4: emaTrendDirection(candleStore.get(pair, "4h")),
    d1: emaTrendDirection(candleStore.get(pair, "1d")),
  };
  return { pair, direction, ...buildMarketSigns({ direction, candles, trends, regime, now }) };
}
