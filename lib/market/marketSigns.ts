import { detectSwingPoints } from "./detectors/swings";
import { calculateAtr } from "./indicators/atr";
import { TIMEFRAME_MS } from "./timeframes";
import type { Candle, MarketRegime } from "./types";

/**
 * The four things the operator wants to look at before placing a manual trade (request
 * 2026-11-01): the last closed 15-minute candle, the bigger trend, whether price is moving
 * sideways, and whether a strong move has stalled at a level it failed at before. Plain
 * reads for a person to weigh. Nothing here affects autopilot or blocks a trade.
 *
 * The stall thresholds are starting values that have not been checked against history,
 * the same status as the sudden-move alarm in priceShock.ts.
 */

const BAR_MS = TIMEFRAME_MS["15m"];
const STALE_AFTER_MS = 2 * BAR_MS;
const UNDECIDED_BODY_FRACTION = 0.1;
const STRONG_BODY_FRACTION = 0.6;

const MIN_STALL_CANDLES = 40;
const MOVE_CANDLES = 6;
const PAUSE_CANDLES = 3;
const LEVEL_LOOKBACK_CANDLES = 96; // one trading day of 15-minute candles
const STRONG_MOVE_ATR = 2;
const PAUSE_RANGE_ATR = 1;
const NEAR_LEVEL_ATR = 0.5;

export type SignTone = "good" | "caution" | "bad" | "waiting";
export type TrendRead = "bullish" | "bearish" | "neutral";

export interface MarketSign {
  key: "candle" | "trend" | "sideways" | "stall";
  tone: SignTone;
  title: string;
  detail: string;
}

export interface MarketSignsInput {
  direction: "long" | "short";
  /** Closed 15-minute candles only, oldest first. */
  candles: Candle[];
  trends: { h1: TrendRead; h4: TrendRead; d1: TrendRead };
  regime: MarketRegime | null;
  now: number;
}

const side = (direction: "long" | "short") => (direction === "long" ? "Buy" : "Sell");
const trendWord = (trend: TrendRead) => (trend === "bullish" ? "UP" : trend === "bearish" ? "DOWN" : "UNCLEAR");

function candleSign(last: Candle | undefined, direction: "long" | "short", now: number): MarketSign {
  if (!last) return { key: "candle", tone: "waiting", title: "No 15-minute candles yet", detail: "Waiting for price data." };

  const age = now - (last.time + BAR_MS);
  if (age > STALE_AFTER_MS) return { key: "candle", tone: "waiting", title: "No new 15-minute candles", detail: "The market looks closed, or data is delayed. Wait for fresh candles." };

  const body = Math.abs(last.close - last.open);
  const range = last.high - last.low;
  const nextClose = `The next candle closes in ${Math.max(1, Math.ceil((BAR_MS - age) / 60_000))} min. Don't judge a candle before it closes.`;
  if (range <= 0 || body / range < UNDECIDED_BODY_FRACTION) {
    return { key: "candle", tone: "caution", title: "Last 15-minute candle: UNDECIDED", detail: `Buyers and sellers ended about level. ${nextClose}` };
  }

  const isUp = last.close > last.open;
  const strength = body / range >= STRONG_BODY_FRACTION ? "strong " : "";
  const agrees = isUp === (direction === "long");
  return {
    key: "candle",
    tone: agrees ? "good" : "caution",
    title: `Last 15-minute candle: ${strength}${isUp ? "UP" : "DOWN"}`,
    detail: `${agrees ? `Agrees with your ${side(direction)}.` : `Goes against your ${side(direction)}.`} ${nextClose}`,
  };
}

function trendSign(trends: MarketSignsInput["trends"], direction: "long" | "short"): MarketSign {
  const title = `Bigger trend: 1-hour ${trendWord(trends.h1)} · 4-hour ${trendWord(trends.h4)} · Daily ${trendWord(trends.d1)}`;
  const wanted: TrendRead = direction === "long" ? "bullish" : "bearish";
  const against: TrendRead = direction === "long" ? "bearish" : "bullish";
  if (trends.h1 === wanted && trends.h4 === wanted) return { key: "trend", tone: "good", title, detail: `The 1-hour and 4-hour both agree with your ${side(direction)}.` };
  if (trends.h1 === against && trends.h4 === against) return { key: "trend", tone: "bad", title, detail: `The 1-hour and 4-hour both go against your ${side(direction)}.` };
  return { key: "trend", tone: "caution", title, detail: "The 1-hour and 4-hour don't fully agree with this trade." };
}

function sidewaysSign(regime: MarketRegime | null): MarketSign {
  const sign = (tone: SignTone, title: string, detail: string): MarketSign => ({ key: "sideways", tone, title, detail });
  switch (regime) {
    case "strong_uptrend":
    case "strong_downtrend":
      return sign("good", "Market has a clear direction", `Price is in a strong ${regime === "strong_uptrend" ? "up" : "down"}trend, not moving sideways.`);
    case "range":
    case "consolidation":
      return sign("bad", "Market is moving sideways", "There is no clear direction, so stops get hit more easily. Waiting is safer.");
    case "breakout":
      return sign("caution", "Price is breaking out", "It has left its recent zone. Breakouts can fail, so wait for a candle to close.");
    case "high_volatility":
    case "news_driven":
      return sign("caution", "Market is unusually wild", "Prices are jumping more than normal, so stops can be hit quickly.");
    case "low_volatility":
      return sign("caution", "Market is very quiet", "There may not be enough movement to reach your target.");
    default:
      return sign("waiting", "Market type not known yet", "Not enough candles to read it.");
  }
}

/** A strong move, a small pause, and a past turning point at about the same price. */
function stallSign(candles: Candle[], direction: "long" | "short"): { sign: MarketSign; level: number | null } {
  const clear = (detail: string, tone: SignTone = "good") => ({ sign: { key: "stall" as const, tone, title: tone === "waiting" ? "Stall check not ready" : "No stall at an old level", detail }, level: null });
  if (candles.length < MIN_STALL_CANDLES) return clear("Not enough candles yet.", "waiting");

  const atr = calculateAtr(candles).at(-1);
  if (atr === undefined || !Number.isFinite(atr) || atr <= 0) return clear("Not enough candles yet.", "waiting");

  const pause = candles.slice(-PAUSE_CANDLES);
  const move = candles.slice(-(PAUSE_CANDLES + MOVE_CANDLES), -PAUSE_CANDLES);
  const net = move[move.length - 1].close - move[0].open;
  const pauseHigh = Math.max(...pause.map((c) => c.high));
  const pauseLow = Math.min(...pause.map((c) => c.low));
  if (Math.abs(net) < STRONG_MOVE_ATR * atr || pauseHigh - pauseLow > PAUSE_RANGE_ATR * atr) {
    return clear("No strong move has stopped at an old level right now.");
  }

  const movedUp = net > 0;
  const lastMoveCandle = candles.length - PAUSE_CANDLES - MOVE_CANDLES;
  const earlier = candles.slice(Math.max(0, lastMoveCandle - LEVEL_LOOKBACK_CANDLES), lastMoveCandle);
  const reached = movedUp ? Math.max(...[...move, ...pause].map((c) => c.high)) : Math.min(...[...move, ...pause].map((c) => c.low));
  const turningPoints = detectSwingPoints(earlier).filter((s) => s.type === (movedUp ? "high" : "low") && Math.abs(s.price - reached) <= NEAR_LEVEL_ATR * atr);
  if (turningPoints.length === 0) return clear("Price has paused, but not at a level it failed at before.");

  const level = turningPoints[turningPoints.length - 1].price;
  const withTheMove = movedUp === (direction === "long");
  return {
    level,
    sign: {
      key: "stall",
      tone: withTheMove ? "bad" : "caution",
      title: `Strong move ${movedUp ? "up" : "down"} stalled near ${level}`,
      detail: withTheMove ? `Price turned back from about here before. A ${side(direction)} here could reverse quickly.` : "Price turned back from about here before, but it may still break through.",
    },
  };
}

export function buildMarketSigns(input: MarketSignsInput): { signs: MarketSign[]; stallLevel: number | null } {
  const stall = stallSign(input.candles, input.direction);
  return {
    signs: [candleSign(input.candles.at(-1), input.direction, input.now), trendSign(input.trends, input.direction), sidewaysSign(input.regime), stall.sign],
    stallLevel: stall.level,
  };
}
