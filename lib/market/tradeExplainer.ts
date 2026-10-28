// Beginner-friendly "Explain Trade" read for the chart (web ExplainTradePanel and
// forex-ai-mobile's copy of this file -- keep the two identical, it has no imports on
// purpose so it can be copied verbatim). Everything here is DESCRIPTION of real data:
// the trade's own entry/SL/TP/confidence come from the signal engine or the open
// position, the trend from the engine's D1/H4/H1 read, and the rest from the candles
// themselves. It never decides or changes a trade, and the "next candle" read is a lean
// worded as one, not a forecast -- a single candle is close to a coin flip.

export interface ExplainCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

export type TrendDir = "bullish" | "bearish" | "neutral";

export interface ExplainTrade {
  kind: "signal" | "position" | "plan";
  direction: "long" | "short";
  entry: number;
  stopLoss: number | null;
  takeProfit: number;
  /** 0-100 from the signal engine. Null for an open position (no score at that point),
   * or for a manual plan no engine setup agrees with -- which counts as low confidence. */
  confidence: number | null;
  confluences: string[];
}

export interface ExplainInput {
  /** Oldest first; the LAST element is the still-forming candle and is never analysed. */
  candles: ExplainCandle[];
  trade: ExplainTrade | null;
  trends: { d1: TrendDir; h4: TrendDir; h1: TrendDir } | null;
  /** Plain-language reason the engine gave for "no trade" (shown when trade is null). */
  noTradeReason: string | null;
  /** Daily candles, oldest first, last one still forming -- only for Yesterday Analysis. */
  dailyCandles: ExplainCandle[] | null;
  format: (price: number) => string;
}

export interface CandleLesson {
  index: number; // 1 = oldest of the analysed candles
  time: number;
  color: "green" | "red" | "doji";
  text: string;
}

export interface TradeExplanation {
  trade: {
    direction: "long" | "short";
    a: string;
    b: string;
    sl: string | null;
    riskReward: string | null;
    confidence: number | null;
    lowConfidence: boolean;
    kind: "signal" | "position" | "plan";
  } | null;
  trend: string;
  supportResistance: string;
  candles: string;
  structure: string;
  control: string;
  setupReasons: string[];
  nextCandle: { lean: "up" | "down" | "unclear"; text: string };
  lessons: CandleLesson[];
  yesterday: string | null;
}

export const ANALYSED_CANDLE_COUNT = 5;
export const LOW_CONFIDENCE_THRESHOLD = 70;
const SR_LOOKBACK = 30;
const STRUCTURE_LOOKBACK = 20;

/** The completed candles the explanation reads (the forming candle is excluded) --
 * exported so the chart can number/highlight exactly the same ones. */
export function analysedCandles<T extends ExplainCandle>(candles: T[]): T[] {
  const closed = candles.slice(0, -1);
  return closed.slice(-ANALYSED_CANDLE_COUNT);
}

const CONFLUENCE_TEXT: Record<string, string> = {
  liquidity_sweep: "Liquidity grab: price poked past a recent high/low to trigger other traders' stop orders, then turned back — a classic move before a real push the other way.",
  bos: "Break of structure: price broke past a previous swing point in the trade's direction, showing that side is strong enough to push on.",
  choch: "Change of character: the first break against the old direction — an early sign the trend may be turning.",
  order_block: "Order block: the last opposite candle before a strong move. Big traders often defend this area when price comes back to it.",
  fvg: "Fair value gap: a fast move left a 'gap' between candles, and price often comes back to fill it before continuing.",
  killzone: "Timing: London/New York hours, when most of the day's volume trades and moves are more reliable.",
  ema_trend: "Moving averages point the same way as the trade.",
  trend_ema_stack: "The fast, medium and slow moving averages are stacked in the trade's direction — a clean trend.",
  rsi_momentum: "RSI momentum agrees with the trade's direction.",
  macd_crossover: "MACD crossed in the trade's direction — momentum is turning that way.",
  volume: "Volume was above normal, so the move had real participation behind it.",
  market_structure: "Recent highs and lows are stepping in the trade's direction.",
  adx: "ADX shows the market is trending, not drifting sideways.",
  candlestick: "A recognised reversal/continuation candle pattern formed at the entry area.",
  multi_timeframe: "Higher timeframes agree with the trade's direction.",
  supertrend: "Supertrend indicator agrees with the direction.",
  currency_strength: "Currency strength supports it (the bought currency is stronger than the sold one).",
  rsi_divergence: "RSI divergence: price and momentum disagree, often a sign the move is running out of steam.",
  range_regime: "The market is ranging, so the setup trades bounces between the edges.",
  boundary_touch: "Price touched the edge of its recent range.",
  rsi_extreme: "RSI is stretched (overbought/oversold), so a pullback is more likely.",
  rejection_candle: "A rejection candle (long wick) shows the edge of the range was defended.",
  trend_regime: "The market is clearly trending.",
  higher_timeframe_confluence: "Higher timeframes line up with the trade.",
  pullback_reset: "Price pulled back inside the trend, offering a better-priced entry.",
};

function colorOf(c: ExplainCandle): "green" | "red" | "doji" {
  const range = c.high - c.low;
  const body = Math.abs(c.close - c.open);
  if (range > 0 && body < range * 0.1) return "doji";
  return c.close > c.open ? "green" : c.close < c.open ? "red" : "doji";
}

function trendWord(dir: TrendDir): string {
  return dir === "bullish" ? "up" : dir === "bearish" ? "down" : "sideways";
}

function describeTrend(input: ExplainInput, closed: ExplainCandle[]): string {
  const parts: string[] = [];
  if (input.trends) {
    const { d1, h4, h1 } = input.trends;
    parts.push(`Daily is going ${trendWord(d1)}, 4-hour ${trendWord(h4)}, 1-hour ${trendWord(h1)}.`);
    if (d1 === h4 && d1 !== "neutral") parts.push(`The bigger picture clearly points ${trendWord(d1)}.`);
    else parts.push("The bigger timeframes disagree, so the overall direction is mixed — be careful.");
  }
  const lookback = closed.slice(-STRUCTURE_LOOKBACK);
  if (lookback.length >= 2) {
    const first = lookback[0].close;
    const last = lookback[lookback.length - 1].close;
    const word = last > first ? "risen" : last < first ? "fallen" : "gone nowhere";
    parts.push(`On this chart, price has ${word} over the last ${lookback.length} candles.`);
  }
  return parts.join(" ") || "Not enough data yet to read the trend.";
}

function describeSupportResistance(input: ExplainInput, closed: ExplainCandle[]): string {
  const window = closed.slice(-SR_LOOKBACK);
  if (window.length < 5) return "Not enough candles yet to find support and resistance.";
  const resistance = Math.max(...window.map((c) => c.high));
  const support = Math.min(...window.map((c) => c.low));
  const price = window[window.length - 1].close;
  const span = resistance - support;
  const position = span > 0 ? (price - support) / span : 0.5;
  const where =
    position > 0.75 ? "close to resistance — buyers may run out of room here" : position < 0.25 ? "close to support — sellers may run out of room here" : "in the middle, between the two";
  return (
    `Resistance (a ceiling where sellers stepped in) is around ${input.format(resistance)}. ` +
    `Support (a floor where buyers stepped in) is around ${input.format(support)}. ` +
    `Price is ${where}.`
  );
}

function describeStructure(closed: ExplainCandle[]): { text: string; bias: "up" | "down" | "range" } {
  const window = closed.slice(-STRUCTURE_LOOKBACK);
  if (window.length < 8) return { text: "Not enough candles yet to read market structure.", bias: "range" };
  const half = Math.floor(window.length / 2);
  const early = window.slice(0, half);
  const late = window.slice(half);
  const highUp = Math.max(...late.map((c) => c.high)) > Math.max(...early.map((c) => c.high));
  const lowUp = Math.min(...late.map((c) => c.low)) > Math.min(...early.map((c) => c.low));
  if (highUp && lowUp) return { text: "Higher highs and higher lows — the staircase is stepping UP (bullish structure).", bias: "up" };
  if (!highUp && !lowUp) return { text: "Lower highs and lower lows — the staircase is stepping DOWN (bearish structure).", bias: "down" };
  return { text: "Highs and lows aren't stepping clearly either way — the market is ranging/choppy.", bias: "range" };
}

function describeCandles(recent: ExplainCandle[]): { text: string; greens: number; reds: number } {
  const greens = recent.filter((c) => colorOf(c) === "green").length;
  const reds = recent.filter((c) => colorOf(c) === "red").length;
  const dojis = recent.length - greens - reds;
  const text =
    `Of the last ${recent.length} finished candles, ${greens} are green (bullish — closed higher than they opened), ` +
    `${reds} are red (bearish — closed lower)` +
    (dojis ? ` and ${dojis} are dojis (tiny body — indecision).` : ".");
  return { text, greens, reds };
}

function lessonFor(c: ExplainCandle, index: number, format: (p: number) => string): CandleLesson {
  const color = colorOf(c);
  const range = c.high - c.low;
  const body = Math.abs(c.close - c.open);
  const upperWick = c.high - Math.max(c.open, c.close);
  const lowerWick = Math.min(c.open, c.close) - c.low;
  const bits: string[] = [];
  if (color === "green") bits.push(`Green: opened ${format(c.open)}, closed higher at ${format(c.close)} — buyers won this candle.`);
  else if (color === "red") bits.push(`Red: opened ${format(c.open)}, closed lower at ${format(c.close)} — sellers won this candle.`);
  else bits.push(`Doji: opened and closed almost at the same price (${format(c.close)}) — buyers and sellers were evenly matched.`);
  if (range > 0 && body > range * 0.7) bits.push("Big body, small wicks — a strong, confident move.");
  if (range > 0 && upperWick > Math.max(body, range * 0.4)) bits.push("Long upper wick — price went up but sellers pushed it back down.");
  if (range > 0 && lowerWick > Math.max(body, range * 0.4)) bits.push("Long lower wick — price dipped but buyers pushed it back up.");
  return { index, time: c.time, color, text: bits.join(" ") };
}

function describeNextCandle(recent: ExplainCandle[]): { lean: "up" | "down" | "unclear"; text: string } {
  const last = recent[recent.length - 1];
  if (!last || recent.length < 3) return { lean: "unclear", text: "Not enough finished candles yet to read the next one." };
  const reasons: { score: number; text: string }[] = [];
  const lastColor = colorOf(last);
  if (lastColor === "green") reasons.push({ score: 1, text: "the last candle closed green" });
  if (lastColor === "red") reasons.push({ score: -1, text: "the last candle closed red" });
  const range = last.high - last.low;
  if (range > 0) {
    const closePos = (last.close - last.low) / range;
    if (closePos > 0.7) reasons.push({ score: 1, text: "it closed near its high (buyers held on to the end)" });
    if (closePos < 0.3) reasons.push({ score: -1, text: "it closed near its low (sellers held on to the end)" });
  }
  const tail = recent.slice(-3);
  if (tail[0].close < tail[1].close && tail[1].close < tail[2].close) reasons.push({ score: 1, text: "the last three candles each closed higher" });
  if (tail[0].close > tail[1].close && tail[1].close > tail[2].close) reasons.push({ score: -1, text: "the last three candles each closed lower" });

  const score = reasons.reduce((sum, r) => sum + r.score, 0);
  const caveat = " This is a lean, not a promise — one candle on its own is close to a coin flip.";
  if (score >= 2) {
    return { lean: "up", text: `The next candle may move up because ${reasons.filter((r) => r.score > 0).map((r) => r.text).join(", and ")}.${caveat}` };
  }
  if (score <= -2) {
    return { lean: "down", text: `The next candle may move down because ${reasons.filter((r) => r.score < 0).map((r) => r.text).join(", and ")}.${caveat}` };
  }
  return { lean: "unclear", text: "No clear lean for the next candle — the recent candles are mixed, so neither side has the upper hand right now." };
}

function describeYesterday(input: ExplainInput): string | null {
  const daily = input.dailyCandles;
  if (!daily || daily.length < 2) return null;
  const y = daily[daily.length - 2];
  const color = colorOf(y);
  const range = y.high - y.low;
  const closePos = range > 0 ? (y.close - y.low) / range : 0.5;
  const dayWord = color === "green" ? "closed UP (green)" : color === "red" ? "closed DOWN (red)" : "closed almost where it opened (doji — indecision)";
  const finish =
    closePos > 0.7 ? "It finished near its high, so buyers ended the day in charge." : closePos < 0.3 ? "It finished near its low, so sellers ended the day in charge." : "It finished mid-range, so neither side ended the day clearly in charge.";
  const suggestion =
    closePos > 0.7 && color === "green"
      ? "That often (not always) carries into early buying today; yesterday's high is the first level to watch above."
      : closePos < 0.3 && color === "red"
        ? "That often (not always) carries into early selling today; yesterday's low is the first level to watch below."
        : "No strong carry-over either way; watch whether price breaks yesterday's high or low first.";
  return `Yesterday ${dayWord}: from ${input.format(y.open)} to ${input.format(y.close)}, high ${input.format(y.high)}, low ${input.format(y.low)}. ${finish} ${suggestion}`;
}

export function explainTrade(input: ExplainInput): TradeExplanation {
  const closed = input.candles.slice(0, -1);
  const recent = analysedCandles(input.candles);
  const structure = describeStructure(closed);
  const candleRead = describeCandles(recent);

  let control: string;
  if (structure.bias === "up" && candleRead.greens > candleRead.reds) control = "Buyers are in control: the structure is stepping up and most recent candles are green.";
  else if (structure.bias === "down" && candleRead.reds > candleRead.greens) control = "Sellers are in control: the structure is stepping down and most recent candles are red.";
  else if (candleRead.greens > candleRead.reds + 1) control = "Buyers have the short-term edge (more green candles), but the bigger structure doesn't confirm it yet.";
  else if (candleRead.reds > candleRead.greens + 1) control = "Sellers have the short-term edge (more red candles), but the bigger structure doesn't confirm it yet.";
  else control = "Neither side is clearly in control right now.";

  let trade: TradeExplanation["trade"] = null;
  if (input.trade) {
    const t = input.trade;
    const risk = t.stopLoss !== null ? Math.abs(t.entry - t.stopLoss) : 0;
    const reward = Math.abs(t.takeProfit - t.entry);
    trade = {
      direction: t.direction,
      a: input.format(t.entry),
      b: input.format(t.takeProfit),
      sl: t.stopLoss !== null ? input.format(t.stopLoss) : null,
      riskReward: risk > 0 ? `1:${(reward / risk).toFixed(1)}` : null,
      confidence: t.confidence,
      lowConfidence: t.confidence === null ? t.kind === "plan" : t.confidence < LOW_CONFIDENCE_THRESHOLD,
      kind: t.kind,
    };
  }

  return {
    trade,
    trend: describeTrend(input, closed),
    supportResistance: describeSupportResistance(input, closed),
    candles: candleRead.text,
    structure: structure.text,
    control,
    setupReasons: (input.trade?.confluences ?? []).map((c) => CONFLUENCE_TEXT[c]).filter((t): t is string => Boolean(t)),
    nextCandle: describeNextCandle(recent),
    lessons: recent.map((c, i) => lessonFor(c, i + 1, input.format)),
    yesterday: describeYesterday(input),
  };
}
