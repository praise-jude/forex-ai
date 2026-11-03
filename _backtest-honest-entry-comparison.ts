import { config } from "dotenv";
config({ path: "./.env.local" });

// Honest-entry comparison (2026-11-03): SMC and Trend entered the way live really can --
// "live_drift" (today's live behaviour) and "market_close" (enter at the signal bar's close,
// keep the stop, target N x the new stop distance). backtestEngine.ts's entryModel. SMC runs
// with live settings (every hour, no D1/H4 check). Pass "trend" as the 3rd arg for Trend.

const DAY_MS = 24 * 60 * 60 * 1000;
const LEAD_IN_DAYS = { d1: 220, h4: 40, h1: 10, primary: 3 };
const LIVE = { breakEvenTriggerR: 0.5, trailingArmTriggerR: 1.0, trailingDistanceFractionOfStop: 1.0, partialCloseEnabled: true, partialCloseFraction: 0.5, riskPct: 1 };

async function main() {
  const { getBacktestAccount, loadHistoricalRange, loadSymbolSpecs } = await import("./lib/market/backtest/historyLoader");
  const { runBacktest } = await import("./lib/market/backtest/backtestEngine");
  const { applyEarlyInvalidation } = await import("./lib/market/backtest/backtestInvalidation");
  const { toJournalEntries, DEFAULT_HYPOTHETICAL_EQUITY } = await import("./lib/market/backtest/backtestStats");
  const { getPerformanceStats } = await import("./lib/market/tradeJournal");
  const { evaluateSignalDualDirection } = await import("./lib/market/signalEngine");
  const { evaluateTrendContinuationForBacktest } = await import("./lib/market/trendContinuationEngine");
  const engine = process.argv[3] === "trend" ? "trend" : "smc";
  const { DEFAULT_REALISTIC_SPREAD_FRACTION } = await import("./lib/market/backtest/constants");
  const { PAIRS } = await import("./lib/market/types");
  type Pair = (typeof PAIRS)[number];

  const timeframe = (process.argv[2] ?? "15m") as "15m" | "30m" | "1h";
  const pairs = PAIRS;

  // "plain" switches off live trade management (break-even at 0.5R, trailing from 1R, 50%
  // partial close), so a trade only ever ends at its stop or its target. "zeroSpread" drops
  // the spread cost entirely -- a diagnostic, to see how much of the result the spread is.
  const variants: { name: string; entryModel: "live_drift" | "market_close"; rr: number; plain: boolean; zeroSpread: boolean }[] = [
    { name: `${engine}: close, 1.0x, plain, real spread`, entryModel: "market_close", rr: 1.0, plain: true, zeroSpread: false },
    { name: `${engine}: close, 1.5x, plain, real spread`, entryModel: "market_close", rr: 1.5, plain: true, zeroSpread: false },
    { name: `${engine}: close, 1.0x, plain, ZERO spread`, entryModel: "market_close", rr: 1.0, plain: true, zeroSpread: true },
    { name: `${engine}: close, 1.5x, plain, ZERO spread`, entryModel: "market_close", rr: 1.5, plain: true, zeroSpread: true },
  ];

  const account = await getBacktestAccount();
  console.error("fetching real symbol specs...");
  // Live specs need the broker's live (RPC) connection, which brokers often take down at
  // weekends -- 2026-10-31 it never synchronized and the run stalled here, although plain
  // REST history worked fine. Specs only drive dollar SIZING; every figure this script
  // compares (win rate, avg R, profit factor, drawdown R) is measured in R, relative to each
  // trade's own stop. So: try live specs briefly, else use standard contract sizes.
  const SPEC_TIMEOUT_MS = 60_000;
  const FALLBACK_SPECS: Record<string, { contractSize: number; point: number }> = {
    "EUR/USD": { contractSize: 100_000, point: 0.00001 },
    "GBP/USD": { contractSize: 100_000, point: 0.00001 },
    "USD/CAD": { contractSize: 100_000, point: 0.00001 },
    "XAU/USD": { contractSize: 100, point: 0.01 },
    "XAG/USD": { contractSize: 5_000, point: 0.001 },
    USOIL: { contractSize: 1_000, point: 0.001 },
  };
  let specs = await Promise.race([
    loadSymbolSpecs(account, pairs).catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), SPEC_TIMEOUT_MS)),
  ]);
  if (!specs || specs.size < pairs.length) {
    console.error("live symbol specs unavailable -- using standard contract sizes (R-based results are unaffected)");
    specs = new Map(
      pairs.map((pair) => {
        const f = FALLBACK_SPECS[pair] ?? { contractSize: 100_000, point: 0.00001 };
        return [pair, { contractSize: f.contractSize, point: f.point, volumeStep: 0.01, volumeMin: 0.01, volumeMax: 100 }] as const;
      })
    );
  }

  const windowEnd = Date.now();
  const longest = 180;
  const loadStart = windowEnd - longest * DAY_MS;
  const seriesByPair = new Map<Pair, { primary: unknown[]; h1: unknown[]; h4: unknown[]; d1: unknown[] }>();
  for (const pair of pairs) {
    console.error(`loading ${pair}...`);
    const primary = await loadHistoricalRange(account, pair, timeframe, new Date(loadStart - LEAD_IN_DAYS.primary * DAY_MS), new Date(windowEnd));
    const h1 = await loadHistoricalRange(account, pair, "1h", new Date(loadStart - LEAD_IN_DAYS.h1 * DAY_MS), new Date(windowEnd));
    const h4 = await loadHistoricalRange(account, pair, "4h", new Date(loadStart - LEAD_IN_DAYS.h4 * DAY_MS), new Date(windowEnd));
    const d1 = await loadHistoricalRange(account, pair, "1d", new Date(loadStart - LEAD_IN_DAYS.d1 * DAY_MS), new Date(windowEnd));
    seriesByPair.set(pair, { primary, h1, h4, d1 });
  }

  for (const lookbackDays of [90, 180]) {
    const windowStart = windowEnd - lookbackDays * DAY_MS;
    console.log(`\n=== ${lookbackDays}-day window ===`);
    console.log("variant".padEnd(44) + "trades".padStart(8) + "winRate".padStart(10) + "avgR".padStart(8) + "profitFactor".padStart(14) + "maxDDR".padStart(9));
    console.log("-".repeat(44 + 8 + 10 + 8 + 14 + 9));

    for (const variant of variants) {
      const realisticSim = {
        positionManagement: {
          breakEvenTriggerR: variant.plain ? Number.POSITIVE_INFINITY : LIVE.breakEvenTriggerR,
          trailingArmTriggerR: variant.plain ? Number.POSITIVE_INFINITY : LIVE.trailingArmTriggerR,
          trailingDistanceFractionOfStop: LIVE.trailingDistanceFractionOfStop,
          partialCloseEnabled: variant.plain ? false : LIVE.partialCloseEnabled,
        },
        partialCloseFraction: LIVE.partialCloseFraction,
        spreadFractionOfStop: variant.zeroSpread ? 0 : DEFAULT_REALISTIC_SPREAD_FRACTION,
        specs: variant.zeroSpread ? undefined : specs,
      };
      const realisticSizing = { specs, equity: DEFAULT_HYPOTHETICAL_EQUITY, riskPct: LIVE.riskPct };

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const allResults: any[] = [];
      for (const pair of pairs) {
        const s = seriesByPair.get(pair)!;
        const raw = runBacktest({
          pair,
          timeframe,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          primary: s.primary as any,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          h1: s.h1 as any,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          h4: s.h4 as any,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          d1: s.d1 as any,
          windowStart,
          windowEnd,
          realistic: realisticSim,
          evaluate:
            engine === "trend"
              ? evaluateTrendContinuationForBacktest
              : // eslint-disable-next-line @typescript-eslint/no-explicit-any
                (candles: any, p: any, tf: any, htf: any, overrides: any) =>
                  evaluateSignalDualDirection(candles, p, tf, htf, { ...overrides, ignoreKillzone: true, trendAgreementMode: "off" }),
          entryModel: variant.entryModel,
          marketCloseRewardRisk: variant.rr,
        });
        allResults.push(...applyEarlyInvalidation(raw));
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const row = (name: string, results: any[]) => {
        const stats = getPerformanceStats(toJournalEntries(results, undefined, realisticSizing).entries);
        const pf = stats.profitFactor === null ? "n/a" : stats.profitFactor.toFixed(2);
        const avgR = stats.averageR === null ? "n/a" : stats.averageR.toFixed(3);
        const maxDD = stats.maxDrawdownR === null ? "n/a" : stats.maxDrawdownR.toFixed(2);
        console.log(name.padEnd(44) + String(stats.count).padStart(8) + `${stats.winRate.toFixed(1)}%`.padStart(10) + avgR.padStart(8) + pf.padStart(14) + maxDD.padStart(9));
      };
      row(variant.name, allResults);
    }
  }

  console.log("\ndone.");
}

// Explicit exit: an abandoned live-spec RPC connection (see SPEC_TIMEOUT_MS) would
// otherwise keep retrying and hold the process open after the results are printed.
main()
  .then(() => process.exit(0))
  .catch((err) => {
  console.error("FATAL:", err);
  process.exit(1);
});
