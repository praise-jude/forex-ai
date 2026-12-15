import type { JournalEntry } from "./tradeJournal";
import { BREAKOUT_SIGNAL_ID_PREFIX, TOKYO_SIGNAL_ID_PREFIX, BREAKOUT_4H_SIGNAL_ID_PREFIX } from "./strategies/candidates";

/**
 * The London breakout's live scorecard against its honest backtest (operator request
 * 2026-11-07): is it doing in real trading what the test said it would? The test
 * re-run 2026-11-10 with the live settings (no correlation cap, five pairs, 180 days: 473
 * trades) expected roughly a 42% win rate, +0.01R per trade and a profit factor of about
 * 1.02 (90 days: 1.30) -- a thin edge, so it says "too early" until enough trades have
 * closed to tell luck from a real drift.
 */

export const TEST_EXPECTATION = { winRatePct: 42, averageR: 0.01, profitFactor: 1.02 };
/** The 4h breakout's own test (180 days, 2x target, six pairs): about a 38% win rate and a profit factor near 1.3. */
export const TEST_EXPECTATION_4H = { winRatePct: 38, averageR: 0.1, profitFactor: 1.29 };
/** SMC, Range and Trend have no backtest behind it, so there is no promised win rate: the card shows the plain break-even bar (profit factor 1). */
export const TEST_EXPECTATION_ENGINE = { winRatePct: 0, averageR: 0, profitFactor: 1 };
export const SCORECARD_MIN_TRADES = 20;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export interface ScorecardStats {
  trades: number;
  wins: number;
  winRatePct: number;
  netUsd: number;
  averageR: number | null;
  profitFactor: number | null;
}

export interface LondonScorecard {
  week: ScorecardStats;
  sinceStart: ScorecardStats;
  verdict: "too_early" | "on_track" | "below_test" | "well_below_test";
  advice: string;
}

function stats(entries: JournalEntry[]): ScorecardStats {
  const wins = entries.filter((e) => e.profit > 0);
  const grossWin = wins.reduce((sum, e) => sum + e.profit, 0);
  const grossLoss = -entries.filter((e) => e.profit < 0).reduce((sum, e) => sum + e.profit, 0);
  const rs = entries.map((e) => e.rMultiple).filter((r): r is number => r !== null);
  return {
    trades: entries.length,
    wins: wins.length,
    winRatePct: entries.length ? Math.round((wins.length / entries.length) * 100) : 0,
    netUsd: Number((grossWin - grossLoss).toFixed(2)),
    averageR: rs.length ? Number((rs.reduce((a, b) => a + b, 0) / rs.length).toFixed(3)) : null,
    profitFactor: grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : null,
  };
}

/** Pure. Live London breakout trades are the journal's live entries whose signal id carries
 * the breakout prefix (BREAKOUT_SIGNAL_ID_PREFIX). */
export function buildLondonScorecard(entries: JournalEntry[], now: number, account: "live" | "demo" = "live"): LondonScorecard {
  const london = entries.filter(
    (e) => (account === "demo" ? e.account === "demo" : e.account === "live") && e.signalId.startsWith(BREAKOUT_SIGNAL_ID_PREFIX) && !e.signalId.startsWith(TOKYO_SIGNAL_ID_PREFIX) && !e.signalId.startsWith(BREAKOUT_4H_SIGNAL_ID_PREFIX)
  );
  const sinceStart = stats(london);
  const week = stats(london.filter((e) => e.closedAt >= now - WEEK_MS));

  if (sinceStart.trades < SCORECARD_MIN_TRADES) {
    return {
      week,
      sinceStart,
      verdict: "too_early",
      advice: `Too early to judge: ${sinceStart.trades} of the ${SCORECARD_MIN_TRADES} trades needed. Keep risk at 1% and let it run.`,
    };
  }
  const pf = sinceStart.profitFactor ?? (sinceStart.netUsd >= 0 ? Number.POSITIVE_INFINITY : 0);
  if (pf >= 1) return { week, sinceStart, verdict: "on_track", advice: "On track: making money, as the test said it would. Change nothing." };
  if (pf >= 0.8) {
    return { week, sinceStart, verdict: "below_test", advice: "Below the test, but within normal bad luck for a thin edge. Keep risk at 1% and keep watching." };
  }
  return {
    week,
    sinceStart,
    verdict: "well_below_test",
    advice: "Well below the test. Consider locking autopilot and asking Claude to check what has changed before trading on.",
  };
}

/** Pure. The same scorecard for the 4h breakout. Its backtest (180 days, 2x target) gave a profit factor of
 * about 1.29, but nearly all of that came in the last 90 days, so the card judges it by the same rules and
 * says "too early" until SCORECARD_MIN_TRADES have closed. It only informs; it never changes trading. */
export function buildBreakout4hScorecard(entries: JournalEntry[], now: number, account: "live" | "demo" = "live"): LondonScorecard {
  const mine = entries.filter((e) => e.account === account && e.signalId.startsWith(BREAKOUT_4H_SIGNAL_ID_PREFIX));
  return buildLondonScorecard(
    mine.map((e) => ({ ...e, signalId: BREAKOUT_SIGNAL_ID_PREFIX + "london-" + e.signalId })),
    now,
    account
  );
}

/** Pure. The same scorecard for one engine's trades on one account (entries whose signal context says they came from that engine). */
export function buildEngineScorecard(entries: JournalEntry[], now: number, account: "live" | "demo", source: string): LondonScorecard {
  const mine = entries.filter((e) => e.account === account && e.context?.source === source);
  return buildLondonScorecard(
    mine.map((e) => ({ ...e, signalId: BREAKOUT_SIGNAL_ID_PREFIX + "london-" + e.signalId })),
    now,
    account
  );
}

/** The scorecard as plain text, for the weekly digest. */
export function londonScorecardText(card: LondonScorecard): string {
  const line = (label: string, s: ScorecardStats) =>
    `${label}: ${s.trades} trade${s.trades === 1 ? "" : "s"}, ${s.wins} win${s.wins === 1 ? "" : "s"}, ${s.netUsd >= 0 ? "+" : ""}$${s.netUsd.toFixed(2)}`;
  return [
    "London breakout scorecard",
    line("This week", card.week),
    line("Since start", card.sinceStart),
    `Test expects about ${TEST_EXPECTATION.winRatePct}% wins and a profit factor of ${TEST_EXPECTATION.profitFactor}.`,
    card.advice,
  ].join("\n");
}

/** Pure. The weekly "is the edge fading?" alert: null while the strategy is on track or too early to judge,
 * otherwise a short warning with the scorecard's own plain advice. It only informs; it never changes trading. */
export function edgeFadingAlert(scorecard: LondonScorecard): { title: string; body: string } | null {
  if (scorecard.verdict !== "below_test" && scorecard.verdict !== "well_below_test") return null;
  const { sinceStart, week } = scorecard;
  const signed = (n: number) => `${n >= 0 ? "+" : "-"}$${Math.abs(n).toFixed(2)}`;
  const severity = scorecard.verdict === "well_below_test" ? "Edge check: well below the test" : "Edge check: below the test";
  const factor = sinceStart.profitFactor !== null ? `, profit factor ${sinceStart.profitFactor}` : "";
  return {
    title: `⚠️ ${severity}`,
    body: `London breakout, live: ${sinceStart.trades} trades since start, ${sinceStart.wins} wins, net ${signed(sinceStart.netUsd)}${factor}. This week: ${week.trades} trades, net ${signed(week.netUsd)}. ${scorecard.advice}`,
  };
}
