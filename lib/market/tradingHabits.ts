import type { JournalEntry } from "./tradeJournal";
import type { ExecutedTrade } from "./types";

/**
 * The operator's own manual-trading habits, in plain numbers. Operator request 2026-10-31,
 * after their journal showed a 77% win rate but a net loss: an average win of $0.71 against
 * an average loss of $4.89. Only ever informs. It never blocks or changes a trade.
 */

export const HABIT_WINDOW_TRADES = 30;
export const HABIT_MIN_TRADES = 5;
export const MANUAL_TRADES_PER_DAY = 10;
/** The range the operator can set the daily plan to (beginnerTools.ts). */
export const MANUAL_PER_DAY_MIN = 1;
export const MANUAL_PER_DAY_MAX = 20;
export const LOSSES_IN_A_ROW_LIMIT = 2;
const GOOD_WIN_TO_LOSS_RATIO = 1.5;

export type BeginnerTool = "marketSigns" | "tradeLight" | "tradeCheck" | "habits" | "stopWarnings" | "words";
export type BeginnerTools = Record<BeginnerTool, boolean>;
export const BEGINNER_TOOL_KEYS: BeginnerTool[] = ["marketSigns", "tradeLight", "tradeCheck", "habits", "stopWarnings", "words"];
export const BEGINNER_TOOL_LABEL: Record<BeginnerTool, string> = {
  marketSigns: "Market signs",
  tradeLight: "Trade light",
  tradeCheck: "Trade check",
  habits: "My habits",
  stopWarnings: "Stop warnings",
  words: "Trading words",
};

export interface HabitResults {
  trades: number;
  winRatePct: number;
  averageWin: number | null;
  averageLoss: number | null;
  /** How many average wins one average loss takes back. Null without both a win and a loss. */
  winsToCoverLoss: number | null;
  winRateNeededPct: number | null;
  takeProfitHits: number;
  advice: string;
}

export interface TradingHabits {
  manualToday: number;
  manualPerDay: number;
  lossesInRow: number;
  /** Shown beside the place-trade buttons: the two-loss stop, then the daily trade plan. */
  warning: string | null;
  /** For the money amounts in the manual trade check. Null until the account is readable. */
  equity: number | null;
  /** Null until there are enough closed manual trades to mean anything. */
  results: HabitResults | null;
}

export type HabitsSnapshot = TradingHabits & { tools: BeginnerTools };

const average = (values: number[]): number => values.reduce((sum, v) => sum + v, 0) / values.length;
const utcDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

function adviceFor(averageWin: number | null, averageLoss: number | null): string {
  if (averageLoss === null) return "No losses in these trades. Keep a stop loss on every trade.";
  if (averageWin === null) return "No wins in these trades. Slow down and wait for clearer setups.";
  if (averageWin >= averageLoss * GOOD_WIN_TO_LOSS_RATIO) return "Good: your wins are bigger than your losses. Keep letting trades run.";
  if (averageWin >= averageLoss) return "Your wins and losses are about equal. Aim for a target 1.5 times your stop.";
  return "Your wins are too small. Set a target at least 1.5 times your stop, then let the trade run.";
}

function resultsFrom(entries: JournalEntry[]): HabitResults | null {
  const recent = entries
    .filter((e) => e.account === "live" && e.context?.source === "manual")
    .sort((a, b) => b.closedAt - a.closedAt)
    .slice(0, HABIT_WINDOW_TRADES);
  if (recent.length < HABIT_MIN_TRADES) return null;

  const wins = recent.filter((e) => e.profit > 0).map((e) => e.profit);
  const losses = recent.filter((e) => e.profit < 0).map((e) => -e.profit);
  const averageWin = wins.length > 0 ? average(wins) : null;
  const averageLoss = losses.length > 0 ? average(losses) : null;
  const both = averageWin !== null && averageLoss !== null;

  return {
    trades: recent.length,
    winRatePct: Math.round((wins.length / recent.length) * 100),
    averageWin,
    averageLoss,
    winsToCoverLoss: both ? averageLoss / averageWin : null,
    winRateNeededPct: both ? Math.round((averageLoss / (averageLoss + averageWin)) * 100) : null,
    takeProfitHits: recent.filter((e) => e.reason === "take_profit").length,
    advice: adviceFor(averageWin, averageLoss),
  };
}

function tradeCountWarning(manualToday: number, perDay: number): string | null {
  if (manualToday === perDay - 1) return `⚠ This is manual trade number ${perDay} today, your last one for the day.`;
  if (manualToday >= perDay) return `⚠ You have placed ${manualToday} manual trades today. Your plan is ${perDay}. Stopping is safer.`;
  return null;
}

/** Today's manual losses since the last manual trade that didn't lose. */
function lossesInRowToday(entries: JournalEntry[], now: number): number {
  const today = entries
    .filter((e) => e.account === "live" && e.context?.source === "manual" && utcDay(e.closedAt) === utcDay(now))
    .sort((a, b) => b.closedAt - a.closedAt);
  const firstNonLoss = today.findIndex((e) => e.profit >= 0);
  return firstNonLoss === -1 ? today.length : firstNonLoss;
}

function warningFor(manualToday: number, lossesInRow: number, perDay: number): string | null {
  const stop = lossesInRow >= LOSSES_IN_A_ROW_LIMIT ? `⚠ ${lossesInRow} losses in a row. Close the app for today. The next trade is often the one taken out of frustration.` : null;
  return [stop, tradeCountWarning(manualToday, perDay)].filter(Boolean).join(" ") || null;
}

/** "Today" is the UTC day, the same day the daily-loss limit in riskState.ts uses. `perDay` is
 * the operator's own plan (beginnerTools.ts). */
export function buildTradingHabits(
  entries: JournalEntry[],
  trades: ExecutedTrade[],
  now: number,
  equity: number | null = null,
  perDay: number = MANUAL_TRADES_PER_DAY
): TradingHabits {
  const manualToday = trades.filter(
    (t) => t.account === "live" && t.status === "filled" && t.signalId.startsWith("manual-") && utcDay(t.attemptedAt) === utcDay(now)
  ).length;
  const lossesInRow = lossesInRowToday(entries, now);
  return { manualToday, manualPerDay: perDay, lossesInRow, warning: warningFor(manualToday, lossesInRow, perDay), equity, results: resultsFrom(entries) };
}
