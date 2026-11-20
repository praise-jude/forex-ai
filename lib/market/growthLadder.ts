import { BREAKOUT_SIGNAL_ID_PREFIX, TOKYO_SIGNAL_ID_PREFIX } from "./strategies/candidates";
import type { JournalEntry } from "./tradeJournal";

/**
 * The growth ladder (operator request 2026-11-20: "grow a smaller account into a big one"). The
 * London breakout risks a fixed % of the balance per trade. This lets that % climb in small steps
 * ONLY while the live trades keep proving the edge, and drops it straight back to the base the
 * moment they stop. Compounding already happens by itself (every trade is sized off the current
 * balance); the ladder adds more risk only on evidence, never on hope.
 *
 *   Level 0  base risk (RISK_PER_TRADE_PCT / the dashboard's choice)       always the starting point
 *   Level 1  base x1.25   after 20 live London trades whose last 20 are profitable enough
 *   Level 2  base x1.5    after 40 trades, with BOTH the last 40 and the last 20 profitable enough
 *
 * "Profitable enough" = profit factor (in R) at least 1.3 AND average R at least +0.10, measured on
 * the trades themselves. A drawdown of 4R or more from the best point sends it back to level 0 until
 * the curve recovers to within 4R. The rungs are small and capped (GROWTH_LADDER_MAX_RISK_PCT), and
 * none of this touches the daily-loss limit, the consecutive-loss cooldown or the minimum-lot cap.
 * It is a pure function of the journal, so a restart can't lose or invent a level.
 *
 * The thresholds are judgment calls, not backtested numbers: the backtest edge is thin (profit
 * factor about 1.02-1.5 depending on the window), so they are deliberately hard to reach.
 */

export const LADDER_MULTIPLIERS = [1, 1.25, 1.5] as const;
export const LEVEL1_TRADES = 20;
export const LEVEL2_TRADES = 40;
export const MIN_PROFIT_FACTOR = 1.3;
export const MIN_AVERAGE_R = 0.1;
export const DRAWDOWN_TO_BASE_R = 4;

export type LadderLevel = 0 | 1 | 2;

export interface LadderState {
  level: LadderLevel;
  /** The risk % the next London trade uses: the base times the rung, never above the cap. */
  riskPct: number;
  multiplier: number;
  /** Closed live London trades with a computed R. */
  trades: number;
  /** Plain-words reason for the level, for the dashboard and the check-in. */
  reason: string;
  /** Current drop from the best cumulative R, in R. */
  drawdownR: number;
}

interface Window {
  profitFactor: number | null;
  averageR: number;
  passes: boolean;
}

function windowStats(rs: number[]): Window {
  const gain = rs.filter((r) => r > 0).reduce((a, b) => a + b, 0);
  const loss = -rs.filter((r) => r < 0).reduce((a, b) => a + b, 0);
  const averageR = rs.reduce((a, b) => a + b, 0) / rs.length;
  const profitFactor = loss > 0 ? gain / loss : null;
  // No losing trade at all counts as an infinite profit factor, but only with enough trades to be in the window.
  const pfOk = profitFactor === null ? gain > 0 : profitFactor >= MIN_PROFIT_FACTOR;
  return { profitFactor, averageR, passes: pfOk && averageR >= MIN_AVERAGE_R };
}

/**
 * Pure. The risk % a breakout trade uses: a Tokyo trade its own small risk; a London trade the
 * ladder's rung when one is active, else the base; times the correlation cap's own size-down.
 * (executionEngine.ts calls this for every breakout; the ladder is null whenever it is off or
 * does not apply, which leaves the base untouched.)
 */
export function breakoutRiskPct(input: { tokyo: boolean; baseRiskPct: number; tokyoRiskPct: number; ladder: LadderState | null; correlationMultiplier: number }): number {
  const base = input.tokyo ? input.tokyoRiskPct : (input.ladder?.riskPct ?? input.baseRiskPct);
  return base * input.correlationMultiplier;
}

/** Pure. The live London breakout trades that count, oldest first, as their R multiples. */
export function ladderTrades(entries: JournalEntry[], account: "live" | "demo" = "live"): number[] {
  return entries
    .filter((e) => e.account === account &&e.signalId.startsWith(BREAKOUT_SIGNAL_ID_PREFIX) && !e.signalId.startsWith(TOKYO_SIGNAL_ID_PREFIX) && e.rMultiple !== null)
    .slice()
    .sort((a, b) => a.closedAt - b.closedAt)
    .map((e) => e.rMultiple as number);
}

/** Pure. Where the ladder stands for `baseRiskPct`, capped at `maxRiskPct`. */
export function growthLadder(entries: JournalEntry[], baseRiskPct: number, maxRiskPct: number, account: "live" | "demo" = "live"): LadderState {
  const rs = ladderTrades(entries, account);
  let cumulative = 0;
  let peak = 0;
  for (const r of rs) {
    cumulative += r;
    peak = Math.max(peak, cumulative);
  }
  const drawdownR = Number((peak - cumulative).toFixed(2));
  const at = (level: LadderLevel, reason: string): LadderState => {
    const multiplier = LADDER_MULTIPLIERS[level];
    // Never below the base the operator chose, and never above the cap.
    const riskPct = Number(Math.max(baseRiskPct, Math.min(baseRiskPct * multiplier, maxRiskPct)).toFixed(3));
    return { level, riskPct, multiplier: riskPct / baseRiskPct, trades: rs.length, reason, drawdownR };
  };

  if (drawdownR >= DRAWDOWN_TO_BASE_R) return at(0, `Back at base risk: the London trades are ${drawdownR}R below their best (limit ${DRAWDOWN_TO_BASE_R}R).`);
  if (rs.length < LEVEL1_TRADES) return at(0, `Base risk: ${rs.length} of ${LEVEL1_TRADES} live London trades so far.`);

  const last20 = windowStats(rs.slice(-LEVEL1_TRADES));
  if (!last20.passes) {
    return at(0, `Base risk: the last ${LEVEL1_TRADES} trades are not strong enough yet (need profit factor ${MIN_PROFIT_FACTOR}+ and +${MIN_AVERAGE_R}R average).`);
  }
  if (rs.length >= LEVEL2_TRADES && windowStats(rs.slice(-LEVEL2_TRADES)).passes) {
    return at(2, `Top rung: the last ${LEVEL2_TRADES} and ${LEVEL1_TRADES} trades both clear profit factor ${MIN_PROFIT_FACTOR} and +${MIN_AVERAGE_R}R.`);
  }
  return at(1, `First rung: the last ${LEVEL1_TRADES} trades clear profit factor ${MIN_PROFIT_FACTOR} and +${MIN_AVERAGE_R}R.`);
}
