import type { Timeframe } from "../types";

// No server-only imports (fs, MetaApi SDK) in this file on purpose -- both
// backtestRunner.ts (server) and BacktestPanel.tsx (client component) need these same
// values, and a client component can't import anything that pulls in node:fs or
// metaapi.cloud-sdk/node.

// 15m/30m/1h are evaluated by the always-on live signal engine (mirrors
// metaApiConnection.ts's own private SIGNAL_TIMEFRAMES); 4h/1d don't run live but ARE a
// real, currently-reachable path via "Check a pair" on-demand analysis (see
// TimeframeSelector.tsx's own ON_DEMAND_TIMEFRAMES, operator request 2026-09-19) and
// manual trade placement -- so backtesting them tests something genuinely tradeable
// today, not a combination that can never happen. 1w deliberately excluded: no weekly-
// candle concept exists anywhere in this app yet (not in Timeframe itself, not in any
// data feed) -- backtesting it would mean testing a strategy that can't actually be
// placed, live or on-demand. Operator request, 2026-09-23.
export const BACKTEST_TIMEFRAMES: Timeframe[] = ["15m", "30m", "1h", "4h", "1d"];

// "mean_reversion" stays valid so Range runs already in the history keep their label, but
// the run forms only offer BACKTEST_ENGINE_CHOICES: operator request 2026-10-31, Range is
// off and failed its backtest, while Trend is live and had no way to be tested from here.
export type BacktestEngine = "smc" | "mean_reversion" | "trend_continuation" | "london_breakout" | "tokyo_breakout" | "breakout_4h";
export const BACKTEST_ENGINE_CHOICES: BacktestEngine[] = ["london_breakout", "tokyo_breakout", "breakout_4h", "smc", "trend_continuation"];
export const BACKTEST_ENGINE_LABEL: Record<BacktestEngine, string> = {
  smc: "SMC",
  mean_reversion: "Range engine",
  trend_continuation: "Trend engine",
  london_breakout: "London breakout",
  tokyo_breakout: "Tokyo breakout",
  breakout_4h: "4-hour breakout",
};

/** Engines that only trade one timeframe live, so a backtest on any other would test
 * something they never trade. */
export const BACKTEST_ENGINE_TIMEFRAME: Partial<Record<BacktestEngine, Timeframe>> = {
  trend_continuation: "15m",
  london_breakout: "15m",
  tokyo_breakout: "15m",
  breakout_4h: "4h",
};

// The Trend engine only ever runs on closed 15m candles live (see metaApiConnection.ts),
// so a backtest on any other timeframe would test something it never trades.
export const TREND_BACKTEST_TIMEFRAME: Timeframe = "15m";

export const MAX_LOOKBACK_DAYS = 180;
export const DEFAULT_LOOKBACK_DAYS = 60;

// Realistic mode (see backtestEngine.ts's simulateRealisticOutcome) -- a documented
// starting point to tune, not a claimed-precise figure, same posture as every other
// weighted/tuned constant in this codebase (e.g. setupQualityScore.ts's dimension
// weights). 5% of stop distance is a reasonable approximation of a major pair's typical
// spread relative to a real SMC-derived stop, not the wider tolerance
// executionConfig.ts's own maxSpreadFractionOfStop uses for its block-threshold check.
export const DEFAULT_REALISTIC_SPREAD_FRACTION = 0.05;
