import type { Pair } from "./types";

/**
 * Absolute spread ceiling per pair, in pips (operator request 2026-12-04, after the journal showed adverse fills on
 * EUR/USD). riskManager.checkSpread only blocks when the spread eats 20% of the STOP, and a London breakout stop is
 * wide, so a spread several times normal still passed. These ceilings are about 2-3x each pair's usual London spread.
 * They are judgment values, not backtested (the backtest never replays real bid/ask), so the gate ships OFF
 * (SPREAD_GATE_ENABLED) and every block is logged so the numbers can be checked against evidence. It only ever
 * blocks a trade; it never changes size or direction. A pair not listed has no ceiling.
 */
export const MAX_SPREAD_PIPS: Partial<Record<Pair, number>> = {
  "EUR/USD": 2,
  "GBP/USD": 2.5,
  "USD/CAD": 3,
  "AUD/USD": 2.5,
  "AUD/JPY": 3.5,
};

export type SpreadGateResult = { allowed: true } | { allowed: false; code: "wide_spread"; reason: string };

/** Pure. `pip` is the pair's pip size (symbols.ts pipSize). Missing quotes allow the trade, like checkSpread. */
export function checkSpreadPips(input: { pair: Pair; bid: number | undefined; ask: number | undefined; pip: number }): SpreadGateResult {
  const ceiling = MAX_SPREAD_PIPS[input.pair];
  if (ceiling === undefined || input.bid === undefined || input.ask === undefined || input.pip <= 0) return { allowed: true };
  const pips = (input.ask - input.bid) / input.pip;
  if (pips > ceiling) {
    return { allowed: false, code: "wide_spread", reason: `spread is ${pips.toFixed(1)} pips on ${input.pair}, above the ${ceiling}-pip ceiling` };
  }
  return { allowed: true };
}
