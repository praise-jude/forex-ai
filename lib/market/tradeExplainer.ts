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
  /** Milliseconds per candle of `candles`' timeframe -- turns a candle count into time. */
  barMs: number;
  /** Real journal timing for similar past trades reaching TP (25th-75th percentile), or
   * null when there aren't enough closed trades -- preferred over the estimate below. */
  pastTargetDuration: { loMs: number; hiMs: number; sampleSize: number } | null;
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
  /** How long A -> B might take; null without a trade or enough candles. */
  timing: { bars: number; text: string } | null;
  /** What may happen once B is reached, from where B sits against support/resistance. */
  afterTarget: string | null;
  /** The candles' own "possible next move" -- only when there's no engine trade/plan/
   * position to explain. A candle read, never an engine signal; null without enough data. */
  nextMove: (NextMove & { text: string }) | null;
}

export type NextMove =
  | { lean: "unclear" }
  | {
      lean: "up" | "down";
      /** Current price -- where a market order would fill now (A). */
      entry: number;
      /** B: the nearest resistance (up) / support (down), or a 3-average-candle projection
       * when price is already beyond it. */
      target: number;
      targetKind: "resistance" | "support" | "projection";
      /** SL: just beyond the last ANALYSED_CANDLE_COUNT finished candles' extreme. */
      stop: number;
      bars: number;
    };

export const ANALYSED_CANDLE_COUNT = 5;
export const LOW_CONFIDENCE_THRESHOLD = 70;
const SR_LOOKBACK = 30;
const STRUCTURE_LOOKBACK = 20;
const PACE_LOOKBACK = 20;
// Fraction of an average candle's high-low range a steadily trending market typically
// nets per candle -- the assumption behind estimateBarsToTarget, stated in its text.
const TREND_PACE_FRACTION = 0.5;

/** Rough candle count for price to travel entry -> target at a steady trend pace (half
 * the recent average candle range per candle). Null without enough closed candles.
 * Exported so the chart places B at the same estimated time the panel describes. */
export function estimateBarsToTarget(candles: ExplainCandle[], entry: number, target: number): number | null {
  const recent = candles.slice(0, -1).slice(-PACE_LOOKBACK);
  if (recent.length < 5) return null;
  const avgRange = recent.reduce((sum, c) => sum + (c.high - c.low), 0) / recent.length;
  if (avgRange <= 0) return null;
  return Math.max(1, Math.round(Math.abs(target - entry) / (avgRange * TREND_PACE_FRACTION)));
}

function formatSpan(ms: number): string {
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return unit(minutes, "minute");
  const hours = ms / 3_600_000;
  if (hours < 24) return unit(hours < 10 ? Math.round(hours * 2) / 2 : Math.round(hours), "hour");
  return unit(Math.round((hours / 24) * 2) / 2, "day");
}

function describeTiming(input: ExplainInput): { bars: number; text: string } | null {
  const t = input.trade;
  if (!t) return null;
  const bars = estimateBarsToTarget(input.candles, t.entry, t.takeProfit);
  if (bars === null) return null;
  const move = t.direction === "long" ? "rise" : "fall";
  let text =
    `From A, price would need to ${move} for about ${bars} candle${bars === 1 ? "" : "s"} (~${formatSpan(bars * input.barMs)}) to reach B, ` +
    "if it keeps a steady trend pace for this pair (a rough estimate from the average candle size — real moves pause and pull back, so it can take longer, or never get there).";
  const past = input.pastTargetDuration;
  if (past) {
    text += ` Your past trades like this that hit their target took ${formatSpan(past.loMs)}–${formatSpan(past.hiMs)} (${past.sampleSize} trades).`;
  }
  return { bars, text };
}

function describeAfterTarget(input: ExplainInput, closed: ExplainCandle[]): string | null {
  const t = input.trade;
  const window = closed.slice(-SR_LOOKBACK);
  if (!t || window.length < 5) return null;
  const resistance = Math.max(...window.map((c) => c.high));
  const support = Math.min(...window.map((c) => c.low));
  const near = (resistance - support) * 0.1;
  const r = input.format(resistance);
  const s2 = input.format(support);
  if (t.direction === "long") {
    if (Math.abs(t.takeProfit - resistance) <= near) {
      return `B is right at the recent ceiling (resistance ~${r}), where sellers pushed price down before. Once B is reached, the rise may stall there and a pullback or a SELL setup may start.`;
    }
    if (t.takeProfit > resistance) {
      return `B is above the recent ceiling (resistance ~${r}), so price first has to break through it — expect a pause or a dip around ${r} on the way. If it breaks through cleanly, buyers are strong.`;
    }
    return `B is below the recent ceiling (resistance ~${r}), so there's room left above it. After B, price could keep rising toward ${r}, or pull back — watch how the candles behave at B.`;
  }
  if (Math.abs(t.takeProfit - support) <= near) {
    return `B is right at the recent floor (support ~${s2}), where buyers pushed price up before. Once B is reached, the fall may stall there and a bounce or a BUY setup may start.`;
  }
  if (t.takeProfit < support) {
    return `B is below the recent floor (support ~${s2}), so price first has to break through it — expect a pause or a bounce around ${s2} on the way. If it breaks through cleanly, sellers are strong.`;
  }
  return `B is above the recent floor (support ~${s2}), so there's room left below it. After B, price could keep falling toward ${s2}, or bounce — watch how the candles behave at B.`;
}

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

/**
 * "Where may price go next, and how would I trade that?" from the candles alone (operator
 * request 2026-10-29 -- the A/B drawing only ever appeared once an engine had a trade).
 * Direction is the same next-candle lean the panel already states; the target is the
 * nearest support/resistance in that direction; the stop sits just beyond the recent
 * candles. Exported so the chart draws exactly the path the panel describes.
 */
export function estimateNextMove(candles: ExplainCandle[]): NextMove | null {
  const closed = candles.slice(0, -1);
  const recent = closed.slice(-ANALYSED_CANDLE_COUNT);
  const window = closed.slice(-SR_LOOKBACK);
  if (recent.length < 3 || window.length < 5) return null;
  const lean = describeNextCandle(recent).lean;
  if (lean === "unclear") return { lean };

  const entry = candles[candles.length - 1].close;
  const avgRange = window.reduce((sum, c) => sum + (c.high - c.low), 0) / window.length;
  if (avgRange <= 0) return null;
  const resistance = Math.max(...window.map((c) => c.high));
  const support = Math.min(...window.map((c) => c.low));
  const buffer = avgRange * 0.2;

  let target: number;
  let targetKind: "resistance" | "support" | "projection";
  let stop: number;
  if (lean === "up") {
    const roomToResistance = resistance - entry;
    if (roomToResistance > avgRange) {
      target = resistance;
      targetKind = "resistance";
    } else {
      target = entry + avgRange * 3;
      targetKind = "projection";
    }
    stop = Math.min(...recent.map((c) => c.low)) - buffer;
    if (stop >= entry) stop = entry - avgRange;
  } else {
    const roomToSupport = entry - support;
    if (roomToSupport > avgRange) {
      target = support;
      targetKind = "support";
    } else {
      target = entry - avgRange * 3;
      targetKind = "projection";
    }
    stop = Math.max(...recent.map((c) => c.high)) + buffer;
    if (stop <= entry) stop = entry + avgRange;
  }
  return { lean, entry, target, targetKind, stop, bars: estimateBarsToTarget(candles, entry, target) ?? 3 };
}

function describeNextMove(input: ExplainInput): (NextMove & { text: string }) | null {
  if (input.trade) return null;
  const move = estimateNextMove(input.candles);
  if (!move) return null;
  if (move.lean === "unclear") {
    return { ...move, text: "No clear next move — the recent candles are mixed. The safest choice is to wait for a clearer picture." };
  }
  const up = move.lean === "up";
  const where =
    move.targetKind === "projection"
      ? `about ${input.format(move.target)} (price is already near the recent ${up ? "ceiling" : "floor"}, so this is a projection)`
      : `${input.format(move.target)}, the recent ${up ? "ceiling (resistance)" : "floor (support)"}`;
  const risk = Math.abs(move.entry - move.stop);
  const reward = Math.abs(move.target - move.entry);
  const rr = risk > 0 ? `1:${(reward / risk).toFixed(1)}` : "—";
  const text =
    `Possible next move: ${up ? "UP" : "DOWN"} toward ${where}, in about ${move.bars} candle${move.bars === 1 ? "" : "s"} (~${formatSpan(move.bars * input.barMs)}). ` +
    `If you trade it yourself: ${up ? "BUY" : "SELL"} — A (entry) now ~${input.format(move.entry)}, B (take profit) ${input.format(move.target)}, ` +
    `SL ${input.format(move.stop)} (just ${up ? "below" : "above"} the last ${ANALYSED_CANDLE_COUNT} candles). Risk/Reward ${rr}. ` +
    "This comes from reading the candles, not an engine signal — treat it as LOW CONFIDENCE and use the stop.";
  // Cross-check with the engine's own D1/H4 read -- the same higher-timeframe trend the
  // autopilot's trend-agreement gate uses -- so a counter-trend read is flagged plainly.
  const want = up ? "bullish" : "bearish";
  const t = input.trends;
  const agreement = !t
    ? ""
    : t.d1 === want && t.h4 === want
      ? " ✅ The engine's bigger trend (daily and 4-hour) agrees with this direction."
      : t.d1 !== want && t.h4 !== want && t.d1 !== "neutral" && t.h4 !== "neutral"
        ? " ⚠ The engine's bigger trend (daily and 4-hour) points the OTHER way — this would be a counter-trend trade, extra risky."
        : " ⚠ The engine's bigger trend is mixed on this direction — extra caution.";
  return { ...move, text: text + agreement };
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
    timing: describeTiming(input),
    afterTarget: describeAfterTarget(input, closed),
    nextMove: describeNextMove(input),
  };
}
