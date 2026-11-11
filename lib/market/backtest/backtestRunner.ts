import { randomUUID } from "node:crypto";
import fs from "node:fs";
import type { JournalEntry } from "../tradeJournal";
import { getPerformanceStats, type PerformanceStats } from "../tradeJournal";
import type { Candle, Pair, Timeframe } from "../types";
import { PAIRS } from "../types";
import { loadExecutionConfig } from "../executionConfig";
import { getBacktestAccount, loadHistoricalRange, loadSymbolSpecs } from "./historyLoader";
import { runBacktest, type BacktestBarResult, type RealisticSimConfig } from "./backtestEngine";
import { evaluateRangeSignalForBacktest } from "../rangeEngine";
import { evaluateTrendContinuationForBacktest } from "../trendContinuationEngine";
import { evaluateBreakout4h, evaluateLondonBreakout, evaluateTokyoBreakout, LONDON_REWARD_RISK } from "../strategies/candidates";
import { applyEarlyInvalidation } from "./backtestInvalidation";
import { fetchHistoricalEconomicEvents, type EconomicEvent } from "../newsFilter";
import { BACKTEST_ENGINE_LABEL, BACKTEST_ENGINE_TIMEFRAME, BACKTEST_TIMEFRAMES, DEFAULT_REALISTIC_SPREAD_FRACTION, MAX_LOOKBACK_DAYS, TREND_BACKTEST_TIMEFRAME, type BacktestEngine } from "./constants";
import {
  computeProfitFactor,
  computeScoreRangeBreakdown,
  computeSharpeRatio,
  computeStreaks,
  toJournalEntries,
  DEFAULT_HYPOTHETICAL_EQUITY,
  type RealisticSizingConfig,
  type ScoreRangeBucket,
  type StreakStats,
} from "./backtestStats";

export { BACKTEST_TIMEFRAMES, DEFAULT_LOOKBACK_DAYS, MAX_LOOKBACK_DAYS } from "./constants";

// Same fs.readFileSync/writeFileSync JSON-file pattern as tradeJournal.ts -- this app
// has no database for its trading data (see tradeJournal.ts's own comment).
const STORE_FILE = process.env.BACKTEST_STORE_FILE ?? ".backtest-results.json";
const MAX_HISTORY = 20;
const DAY_MS = 24 * 60 * 60 * 1000;

// Lead-in history fetched BEFORE the requested window, per series -- must exceed
// emaTrendDirection's 200-bar EMA warmup on each higher timeframe (see
// lib/market/indicators/emaTrend.ts) and the primary timeframe's own detector lookback
// (liquidity-sweep/structure window, ADX/ATR/RSI/MACD warmups), or the first stretch of
// every backtest window would spuriously read as neutral/no-setup, understating real
// signal count. Lead-in bars are context-only -- never individually scored, see
// backtestEngine.ts's windowStart handling.
const LEAD_IN_DAYS = { d1: 220, h4: 40, h1: 10, primary: 3 };

// The primary series' own lead-in must exceed ITS OWN detector lookback (ADX/ATR/RSI/
// structure warmup) the same way LEAD_IN_DAYS.{h1,h4,d1} do for the higher-timeframe
// context series -- LEAD_IN_DAYS.primary's flat 3 days is plenty for a 15m/30m/1h
// primary (72-288 bars, comfortably past any ~14-50-period indicator's warmup), but
// nowhere near enough once BACKTEST_TIMEFRAMES widened to include 4h/1d as primary
// choices too (2026-09-23): 3 days is only 18 bars at 4h, 3 bars at 1d -- the first
// stretch of the window would spuriously read as neutral/no-setup, same failure mode
// LEAD_IN_DAYS's own doc comment already warns about. Reuses the SAME already-vetted
// day-counts LEAD_IN_DAYS.h4/d1 use for their own EMA-200 warmup as higher-timeframe
// readers -- generous, but a safe reuse rather than a new unvetted number.
function primaryLeadInDays(timeframe: Timeframe): number {
  if (timeframe === "4h") return LEAD_IN_DAYS.h4;
  if (timeframe === "1d") return LEAD_IN_DAYS.d1;
  return LEAD_IN_DAYS.primary;
}

// The 7 majors currencyStrength.ts's own TRACKED_CURRENCIES basket is built from --
// fetched once per run regardless of which pairs are under test, since currency
// strength needs all 7 (see computeHistoricalUsdStrength). Reuses loadHistoricalRange's
// same H1 series shape currencyStrength.ts's own live poll cadence assumes.
const CURRENCY_STRENGTH_PAIRS: Pair[] = ["EUR/USD", "GBP/USD", "USD/JPY", "AUD/USD", "USD/CAD", "USD/CHF", "NZD/USD"];

export interface BacktestRequest {
  pairs: Pair[];
  timeframe: Timeframe;
  lookbackDays: number;
  /** Simulates break-even/trailing-stop position management, real lot-size-based
   * sizing, and spread cost instead of the idealized fixed SL-vs-TP1 outcome -- see
   * backtestEngine.ts's simulateRealisticOutcome. Defaults false so the existing quick/
   * idealized path is unaffected for anyone not opting in. */
  realistic?: boolean;
  /** Which engine to backtest -- defaults to "smc" (runBacktest's own default) so
   * every existing caller is unaffected. "mean_reversion" swaps in
   * rangeEngine.ts's evaluateRangeSignalForBacktest, its own evaluateSignal-shaped
   * adapter, reusing this exact same window-walking/outcome-simulation scaffolding
   * instead of forking it -- the range engine had never actually been backtested
   * before this, despite the scaffolding always having anticipated it.
   * "trend_continuation" does the same with trendContinuationEngine.ts's adapter. */
  engine?: BacktestEngine;
}

export type BacktestStatus = "queued" | "running" | "completed" | "failed" | "cancelled";

export interface BacktestProgress {
  pairsDone: number;
  pairsTotal: number;
  /** Bars evaluated/total WITHIN the pair currently being processed -- each pair's own
   * total bar count isn't known until its history has been fetched, so this resets per
   * pair rather than tracking one global total across the whole run. */
  barsEvaluated: number;
  barsTotal: number;
}

export interface BacktestResult {
  stats: PerformanceStats;
  profitFactor: number | null;
  sharpeRatio: number | null;
  streaks: StreakStats;
  scoreRangeBreakdown: ScoreRangeBucket[];
  /** Signals that fired but never resolved (hit neither SL nor TP1) before the window
   * ran out -- excluded from every stat above, see backtestStats.ts's toJournalEntries. */
  openAtWindowEnd: number;
  perPair: { pair: Pair; stats: PerformanceStats }[];
  entries: JournalEntry[];
}

export interface BacktestJob {
  id: string;
  createdAt: number;
  request: BacktestRequest;
  status: BacktestStatus;
  progress: BacktestProgress;
  error: string | null;
  result: BacktestResult | null;
}

export interface OnDisk {
  history: BacktestJob[];
  /** The job actively queued/running as of the last write -- null once a job finishes
   * normally (it moves into history instead, see run()'s own finally block). If this is
   * still non-null the next time this module loads, the process was killed mid-run
   * (e.g. a redeploy) before it could finish -- see recoverInterruptedJob below, which
   * is what turns a silently-vanished job into an honestly-labeled "failed: interrupted
   * by a restart" history entry instead. */
  current: BacktestJob | null;
}

/**
 * Pure transformation, exported standalone so this recovery logic is unit-testable
 * without mocking the filesystem or constructing a real BacktestRunner: given the
 * on-disk state as of the process's last write, turns any still-queued/running job into
 * an honest "failed" history entry (a job that was actively running when the process
 * died -- most often a redeploy -- has no way to finish, and previously just vanished
 * with no trace at all). Returns `disk` unchanged (same reference) when there's nothing
 * to recover, so a caller can cheaply check whether anything actually changed.
 */
export function recoverInterruptedJob(disk: OnDisk): OnDisk {
  if (!disk.current || (disk.current.status !== "running" && disk.current.status !== "queued")) return disk;

  const interrupted: BacktestJob = {
    ...disk.current,
    status: "failed",
    error: "Interrupted by a server restart (e.g. a redeploy) before it finished -- re-run to try again.",
  };
  return { history: [interrupted, ...disk.history].slice(0, MAX_HISTORY), current: null };
}

// A plain property read (even through an intermediate annotated local) still gets
// narrowed by TS to whatever literal was last assigned to job.status earlier in this
// same function, which makes a later `=== "cancelled"` check against that literal a
// compile error even though the real runtime value can change any time via cancel().
// Reading it through an opaque function call is the reliable way to defeat that
// narrowing.
function readStatus(job: BacktestJob): BacktestStatus {
  return job.status;
}

function readFromDisk(): OnDisk {
  try {
    const raw = fs.readFileSync(/* turbopackIgnore: true */ STORE_FILE, "utf-8");
    const parsed = JSON.parse(raw) as Partial<OnDisk>;
    return { history: parsed.history ?? [], current: parsed.current ?? null };
  } catch {
    return { history: [], current: null };
  }
}

class BacktestRunner {
  private diskState: OnDisk | null = null;
  private current: BacktestJob | null = null;

  /** Runs once, at module load (when the singleton below is first constructed) -- see
   * recoverInterruptedJob's own doc comment. this.current itself deliberately stays
   * null either way (a genuinely fresh process has no job actively running in memory,
   * even if disk still says otherwise). */
  constructor() {
    const disk = this.loadDisk();
    const recovered = recoverInterruptedJob(disk);
    if (recovered !== disk) {
      this.diskState = recovered;
      this.persist();
    }
  }

  private loadDisk(): OnDisk {
    if (!this.diskState) this.diskState = readFromDisk();
    return this.diskState;
  }

  private persist(): void {
    fs.writeFileSync(STORE_FILE, JSON.stringify(this.loadDisk(), null, 2));
  }

  status(): BacktestJob | null {
    return this.current;
  }

  listHistory(): BacktestJob[] {
    return this.loadDisk().history;
  }

  getById(id: string): BacktestJob | null {
    if (this.current?.id === id) return this.current;
    return this.loadDisk().history.find((j) => j.id === id) ?? null;
  }

  /** Concurrency = 1, app-wide -- matches this app's existing one-connection-per-account
   * posture (no worker pool anywhere else). Returns an error, never throws, on an
   * invalid request or a job already in flight. */
  start(request: BacktestRequest): BacktestJob | { error: string } {
    if (this.current && (this.current.status === "queued" || this.current.status === "running")) {
      return { error: "a backtest is already running" };
    }
    if (request.pairs.length === 0 || !request.pairs.every((p) => PAIRS.includes(p))) {
      return { error: "pairs must be a non-empty subset of the configured pairs" };
    }
    if (!BACKTEST_TIMEFRAMES.includes(request.timeframe)) {
      return { error: `timeframe must be one of ${BACKTEST_TIMEFRAMES.join(", ")}` };
    }
    const fixedTimeframe = request.engine ? BACKTEST_ENGINE_TIMEFRAME[request.engine] : undefined;
    if (fixedTimeframe && request.timeframe !== fixedTimeframe) {
      return { error: `${BACKTEST_ENGINE_LABEL[request.engine!]} only trades ${fixedTimeframe}, so it can only be backtested on ${fixedTimeframe}` };
    }
    if (request.engine === "trend_continuation" && request.timeframe !== TREND_BACKTEST_TIMEFRAME) {
      return { error: `the Trend engine only trades ${TREND_BACKTEST_TIMEFRAME}, so it can only be backtested on ${TREND_BACKTEST_TIMEFRAME}` };
    }
    if (!Number.isFinite(request.lookbackDays) || request.lookbackDays < 1 || request.lookbackDays > MAX_LOOKBACK_DAYS) {
      return { error: `lookbackDays must be between 1 and ${MAX_LOOKBACK_DAYS}` };
    }

    const job: BacktestJob = {
      id: randomUUID(),
      createdAt: Date.now(),
      request,
      status: "queued",
      progress: { pairsDone: 0, pairsTotal: request.pairs.length, barsEvaluated: 0, barsTotal: 0 },
      error: null,
      result: null,
    };
    this.current = job;
    this.loadDisk().current = job;
    this.persist();
    void this.run(job); // fire-and-forget -- the API route handler never awaits this
    return job;
  }

  /** Cooperative -- checked between pairs, not mid-fetch/mid-replay. A large single-pair
   * run can't be interrupted instantly, only at the next pair boundary. */
  cancel(id: string): boolean {
    if (this.current?.id === id && this.current.status === "running") {
      this.current.status = "cancelled";
      return true;
    }
    return false;
  }

  private async run(job: BacktestJob): Promise<void> {
    job.status = "running";
    this.persist(); // flush the queued->running transition -- see the constructor's own recovery logic
    try {
      const account = await getBacktestAccount();

      const windowEnd = Date.now();
      const windowStart = windowEnd - job.request.lookbackDays * DAY_MS;
      const allResults: BacktestBarResult[] = [];
      const perPairResults: { pair: Pair; results: BacktestBarResult[] }[] = [];

      // Fetched once for the whole run, independent of job.request.pairs -- currency
      // strength always needs all 5 majors regardless of which pairs are being tested.
      const currencyStrengthCloses: Partial<Record<Pair, Candle[]>> = {};
      for (const csPair of CURRENCY_STRENGTH_PAIRS) {
        if (readStatus(job) === "cancelled") break;
        currencyStrengthCloses[csPair] = await loadHistoricalRange(
          account,
          csPair,
          "1h",
          new Date(windowStart - LEAD_IN_DAYS.h1 * DAY_MS),
          new Date(windowEnd)
        );
      }

      // The same paid FMP subscription that powers the live news_blackout gate (see
      // newsFilter.ts's own FMP_CALENDAR_URL comment) -- an empty FMP_API_KEY makes
      // this resolve to an empty array, and runBacktest already falls back to the same
      // "clear" default it always has when historicalNewsEvents is empty/omitted, so
      // this degrades gracefully for anyone who hasn't configured it.
      const historicalNewsEvents: EconomicEvent[] = await fetchHistoricalEconomicEvents(
        new Date(windowStart - LEAD_IN_DAYS.primary * DAY_MS),
        new Date(windowEnd)
      );

      // Fetched once for the whole run, not per pair -- a single short-lived RPC
      // connection (see historyLoader.ts's loadSymbolSpecs) covering every requested
      // pair, rather than opening/closing one per pair.
      // Honest entries for every engine (2026-11-03): the old backtest filled every signal at
      // its planned entry, which made SMC look strong while it lost live. SMC and Trend now
      // enter only where live's drift rule would let them; the breakouts enter at the bar
      // close with a plain stop and target, the spread always charged, exactly as they trade.
      const breakout = job.request.engine === "london_breakout" || job.request.engine === "tokyo_breakout" || job.request.engine === "breakout_4h";
      let realisticSim: RealisticSimConfig | undefined;
      let realisticSizing: RealisticSizingConfig | undefined;
      if (job.request.realistic || breakout) {
        const liveConfig = loadExecutionConfig("live");
        const specs = await loadSymbolSpecs(account, job.request.pairs);
        realisticSim = {
          positionManagement: {
            breakEvenTriggerR: breakout ? Number.POSITIVE_INFINITY : liveConfig.breakEvenTriggerR,
            trailingArmTriggerR: breakout ? Number.POSITIVE_INFINITY : liveConfig.trailingArmTriggerR,
            trailingDistanceFractionOfStop: liveConfig.trailingDistanceFractionOfStop,
            // Now reflects the account's real setting -- see backtestEngine.ts's
            // simulateRealisticOutcome for the actual blended-two-leg simulation this
            // now drives.
            partialCloseEnabled: breakout ? false : liveConfig.partialCloseEnabled,
          },
          partialCloseFraction: liveConfig.partialCloseFraction,
          spreadFractionOfStop: DEFAULT_REALISTIC_SPREAD_FRACTION,
          specs,
        };
        realisticSizing = {
          specs,
          equity: DEFAULT_HYPOTHETICAL_EQUITY,
          riskPct: job.request.engine === "tokyo_breakout" ? liveConfig.tokyoRiskPerTradePct : liveConfig.riskPerTradePct,
        };
      }

      for (const pair of job.request.pairs) {
        if (readStatus(job) === "cancelled") break;

        // Serial per series, serial per pair -- no Promise.all, matching
        // seedHistory.ts's own single-account serial-loop precedent and staying gentle
        // on MetaApi's per-account rate limits.
        const primary = await loadHistoricalRange(
          account,
          pair,
          job.request.timeframe,
          new Date(windowStart - primaryLeadInDays(job.request.timeframe) * DAY_MS),
          new Date(windowEnd)
        );
        const h1 = await loadHistoricalRange(account, pair, "1h", new Date(windowStart - LEAD_IN_DAYS.h1 * DAY_MS), new Date(windowEnd));
        const h4 = await loadHistoricalRange(account, pair, "4h", new Date(windowStart - LEAD_IN_DAYS.h4 * DAY_MS), new Date(windowEnd));
        const d1 = await loadHistoricalRange(account, pair, "1d", new Date(windowStart - LEAD_IN_DAYS.d1 * DAY_MS), new Date(windowEnd));

        const rawResults = runBacktest({
          pair,
          timeframe: job.request.timeframe,
          primary,
          h1,
          h4,
          d1,
          windowStart,
          windowEnd,
          realistic: realisticSim,
          currencyStrengthCloses,
          historicalNewsEvents,
          evaluate:
            job.request.engine === "mean_reversion"
              ? evaluateRangeSignalForBacktest
              : job.request.engine === "trend_continuation"
                ? evaluateTrendContinuationForBacktest
                : job.request.engine === "london_breakout"
                  ? evaluateLondonBreakout
                  : job.request.engine === "tokyo_breakout"
                    ? evaluateTokyoBreakout
                    : job.request.engine === "breakout_4h"
                      ? evaluateBreakout4h
                      : undefined,
          entryModel: breakout ? "market_close" : "live_drift",
          marketCloseRewardRisk: job.request.engine === "london_breakout" || job.request.engine === "tokyo_breakout" ? LONDON_REWARD_RISK : 2,
          maxSpreadFractionOfStop: loadExecutionConfig("live").maxSpreadFractionOfStop,
          onBar: (done, total) => {
            job.progress.barsEvaluated = done;
            job.progress.barsTotal = total;
          },
        });
        const results = applyEarlyInvalidation(rawResults);

        allResults.push(...results);
        perPairResults.push({ pair, results });
        job.progress.pairsDone++;
        // A bounded-frequency checkpoint (once per pair, not per bar) -- if the process
        // dies before the next one, the recovery logic at least knows how far it got.
        this.persist();
      }

      const converted = toJournalEntries(allResults, undefined, realisticSizing);
      const perPair = perPairResults.map(({ pair, results }) => ({
        pair,
        stats: getPerformanceStats(toJournalEntries(results, undefined, realisticSizing).entries),
      }));

      job.result = {
        stats: getPerformanceStats(converted.entries),
        profitFactor: computeProfitFactor(converted.entries),
        sharpeRatio: computeSharpeRatio(converted.entries),
        streaks: computeStreaks(converted.entries),
        scoreRangeBreakdown: computeScoreRangeBreakdown(converted.entries),
        openAtWindowEnd: converted.openAtWindowEnd,
        perPair,
        entries: converted.entries,
      };
      if (readStatus(job) !== "cancelled") job.status = "completed";
    } catch (err) {
      job.status = "failed";
      job.error = err instanceof Error ? err.message : String(err);
    } finally {
      const state = this.loadDisk();
      state.history.unshift(job);
      state.history = state.history.slice(0, MAX_HISTORY);
      state.current = null;
      this.persist();
    }
  }
}

const globalKey = Symbol.for("forex-ai.backtestRunner");
type GlobalWithRunner = typeof globalThis & { [globalKey]?: BacktestRunner };
const g = globalThis as GlobalWithRunner;

export const backtestRunner: BacktestRunner = g[globalKey] ?? (g[globalKey] = new BacktestRunner());
