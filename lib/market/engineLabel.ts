import type { JournalEntry } from "./tradeJournal";

const BREAKOUT_LABEL: Record<string, string> = {
  london_breakout: "London breakout",
  tokyo_breakout: "Tokyo breakout",
  breakout_4h: "4H breakout",
};
const SOURCE_LABEL: Record<string, string> = {
  smc: "SMC",
  mean_reversion: "Range",
  trend_continuation: "Trend",
  tradingview: "TradingView",
  manual_test: "Manual test",
};

/**
 * Which engine made this trade, in plain words, for the journal (operator request 2026-12-15: "an engine label for every trade").
 * Breakout trades carry it in their signal id (breakout-<engine>-...); the other engines in the signal context; anything else was
 * placed by hand.
 */
export function engineLabelFor(entry: Pick<JournalEntry, "signalId" | "context">): string {
  const breakout = /^breakout-([a-z0-9_]+?)-/.exec(entry.signalId);
  if (breakout && BREAKOUT_LABEL[breakout[1]]) return BREAKOUT_LABEL[breakout[1]];
  const source = entry.context?.source;
  if (source && SOURCE_LABEL[source]) return SOURCE_LABEL[source];
  return "Manual";
}
