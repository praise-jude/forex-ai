import { describe, expect, it } from "vitest";
import { analysedCandles, explainTrade, type ExplainCandle, type ExplainInput } from "../tradeExplainer";

const MIN = 60_000;

function candle(i: number, open: number, close: number, wick = 0.0002): ExplainCandle {
  return { time: i * 15 * MIN, open, close, high: Math.max(open, close) + wick, low: Math.min(open, close) - wick };
}

/** n candles stepping by `step` each, plus one still-forming candle at the end. */
function series(n: number, start: number, step: number): ExplainCandle[] {
  const out: ExplainCandle[] = [];
  for (let i = 0; i < n; i++) out.push(candle(i, start + i * step, start + (i + 1) * step));
  out.push(candle(n, start + n * step, start + n * step)); // forming
  return out;
}

function input(overrides: Partial<ExplainInput>): ExplainInput {
  return {
    candles: [],
    trade: null,
    trends: null,
    noTradeReason: null,
    dailyCandles: null,
    format: (p) => p.toFixed(5),
    barMs: 15 * MIN,
    pastTargetDuration: null,
    ...overrides,
  };
}

describe("analysedCandles", () => {
  it("takes the last 5 CLOSED candles, never the forming one", () => {
    const candles = series(10, 1.1, 0.0001);
    const picked = analysedCandles(candles);
    expect(picked).toHaveLength(5);
    expect(picked[picked.length - 1]).toBe(candles[candles.length - 2]);
  });
});

describe("explainTrade", () => {
  it("reads a steady climb as bullish structure with buyers in control and an up lean", () => {
    const e = explainTrade(input({ candles: series(25, 1.1, 0.0005) }));
    expect(e.structure).toMatch(/stepping UP/);
    expect(e.control).toMatch(/^Buyers are in control/);
    expect(e.nextCandle.lean).toBe("up");
    expect(e.nextCandle.text).toMatch(/^The next candle may move up because/);
    expect(e.trade).toBeNull();
  });

  it("reads a steady fall as bearish with a down lean", () => {
    const e = explainTrade(input({ candles: series(25, 1.2, -0.0005) }));
    expect(e.structure).toMatch(/stepping DOWN/);
    expect(e.control).toMatch(/^Sellers are in control/);
    expect(e.nextCandle.lean).toBe("down");
  });

  it("gives A/B/SL, a 1:x risk-reward and flags confidence under 70", () => {
    const e = explainTrade(
      input({
        candles: series(25, 1.1, 0.0005),
        trade: { kind: "signal", direction: "long", entry: 1.1, stopLoss: 1.099, takeProfit: 1.102, confidence: 65, confluences: ["bos", "order_block", "unknown_tag"] },
      })
    );
    expect(e.trade).toMatchObject({ a: "1.10000", b: "1.10200", sl: "1.09900", riskReward: "1:2.0", lowConfidence: true });
    // Unknown confluence tags are dropped, never shown as a blank reason.
    expect(e.setupReasons).toHaveLength(2);
  });

  it("does not flag an open position (no score) as low confidence", () => {
    const e = explainTrade(
      input({ candles: series(25, 1.1, 0.0005), trade: { kind: "position", direction: "short", entry: 1.1, stopLoss: null, takeProfit: 1.098, confidence: null, confluences: [] } })
    );
    expect(e.trade).toMatchObject({ lowConfidence: false, sl: null, riskReward: null });
  });

  it("numbers lessons oldest-first and only explains yesterday when daily candles are given", () => {
    const candles = series(25, 1.1, 0.0005);
    const without = explainTrade(input({ candles }));
    expect(without.lessons.map((l) => l.index)).toEqual([1, 2, 3, 4, 5]);
    expect(without.yesterday).toBeNull();

    const daily = [candle(0, 1.1, 1.09, 0.0001), candle(1, 1.09, 1.09)]; // red day closing at its low, then today forming
    const withDaily = explainTrade(input({ candles, dailyCandles: daily }));
    expect(withDaily.yesterday).toMatch(/closed DOWN/);
    expect(withDaily.yesterday).toMatch(/sellers ended the day in charge/);
  });

  it("estimates A -> B timing from candle size and reads B against resistance", () => {
    // Every closed candle here has a range of 0.0009 (0.0005 body + 2x 0.0002 wick), so the
    // steady pace is 0.00045/candle and a 0.0018 move needs 4 candles = 1 hour on 15m.
    const candles = series(25, 1.1, 0.0005);
    const lastClose = candles[candles.length - 2].close;
    const resistance = Math.max(...candles.slice(0, -1).slice(-30).map((c) => c.high));
    const e = explainTrade(
      input({
        candles,
        trade: { kind: "signal", direction: "long", entry: lastClose, stopLoss: lastClose - 0.001, takeProfit: lastClose + 0.0018, confidence: 80, confluences: [] },
        pastTargetDuration: { loMs: 2 * 3_600_000, hiMs: 3 * 3_600_000, sampleSize: 12 },
      })
    );
    expect(e.timing?.bars).toBe(4);
    expect(e.timing?.text).toMatch(/rise for about 4 candles \(~1 hour\)/);
    expect(e.timing?.text).toMatch(/took 2 hours–3 hours \(12 trades\)/);
    // TP is above the 30-candle high -> must break resistance first.
    expect(lastClose + 0.0018).toBeGreaterThan(resistance);
    expect(e.afterTarget).toMatch(/above the recent ceiling/);
  });

  it("offers a possible next move with A/B/SL when there's no trade, and none when there is", () => {
    // A steady climb into a fresh high: lean up, but price IS the 30-candle high, so the
    // target is a projection rather than resistance.
    const rising = explainTrade(input({ candles: series(25, 1.1, 0.0005) }));
    expect(rising.nextMove).toMatchObject({ lean: "up", targetKind: "projection" });
    expect(rising.nextMove?.text).toMatch(/^Possible next move: UP/);
    expect(rising.nextMove?.text).toMatch(/LOW CONFIDENCE/);
    if (rising.nextMove && rising.nextMove.lean !== "unclear") {
      expect(rising.nextMove.target).toBeGreaterThan(rising.nextMove.entry);
      expect(rising.nextMove.stop).toBeLessThan(rising.nextMove.entry);
    }

    const withTrade = explainTrade(
      input({ candles: series(25, 1.1, 0.0005), trade: { kind: "signal", direction: "long", entry: 1.1, stopLoss: 1.09, takeProfit: 1.12, confidence: 80, confluences: [] } })
    );
    expect(withTrade.nextMove).toBeNull();
  });

  it("says whether the engine's bigger trend agrees with the next move", () => {
    const candles = series(25, 1.1, 0.0005);
    const agree = explainTrade(input({ candles, trends: { d1: "bullish", h4: "bullish", h1: "bullish" } })).nextMove?.text;
    expect(agree).toMatch(/bigger trend \(daily and 4-hour\) agrees/);
    const against = explainTrade(input({ candles, trends: { d1: "bearish", h4: "bearish", h1: "bullish" } })).nextMove?.text;
    expect(against).toMatch(/points the OTHER way — this would be a counter-trend trade/);
  });

  it("targets the nearest resistance when there's room below it", () => {
    // Fall from 1.13 to 1.1 (30 candles), then three rising closes: lean up with plenty of
    // room under the old high, so B is that resistance.
    const down = series(30, 1.13, -0.001).slice(0, -1);
    const last = down[down.length - 1].close;
    const candles = [...down, candle(30, last, last + 0.0004), candle(31, last + 0.0004, last + 0.0008), candle(32, last + 0.0008, last + 0.0012), candle(33, last + 0.0012, last + 0.0012)];
    const move = explainTrade(input({ candles })).nextMove;
    expect(move).toMatchObject({ lean: "up", targetKind: "resistance" });
  });

  it("has no timing or after-target read without a trade", () => {
    const e = explainTrade(input({ candles: series(25, 1.1, 0.0005) }));
    expect(e.timing).toBeNull();
    expect(e.afterTarget).toBeNull();
  });

  it("says there's no clear lean when recent candles are mixed", () => {
    const candles = [
      ...series(20, 1.1, 0.0001).slice(0, -1),
      candle(20, 1.102, 1.1025),
      candle(21, 1.1025, 1.1021),
      candle(22, 1.1021, 1.1024),
      candle(23, 1.1024, 1.1022),
      candle(24, 1.1022, 1.1022),
    ];
    expect(explainTrade(input({ candles })).nextCandle.lean).toBe("unclear");
  });
});
