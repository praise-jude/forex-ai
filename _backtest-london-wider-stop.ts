import { config } from "dotenv";
config({ path: "./.env.local" });

// London breakout with a WIDER stop (2026-11-20): "are we being stopped out too early?" The stop goes
// 1.25x or 1.5x the live distance beyond the entry (live = at the far side of the Asian range). Each width
// is run two ways, because they answer different questions:
//   "target 1.5x the new stop" -- the same 1.5 reward:risk, so the target moves out with the stop;
//   "keep the live target"     -- the stop widens but the target stays where it is today, so the
//                                 reward:risk shrinks. This is the literal "it would have won if the
//                                 stop had been wider" case.
// Traded exactly as live (entry at the bar close, real spread, 10% spread filter, plain stop and target,
// no break-even or trailing). It replaces the live stop only if it beats it in BOTH the 90 and 180-day
// windows, the same rule the tighter-stop test used. Results are in R, so account size doesn't matter.
//
// Run:  npx tsx _backtest-london-wider-stop.ts     (needs METAAPI_TOKEN and METAAPI_ACCOUNT_ID in .env.local)

const DAY_MS = 24 * 60 * 60 * 1000;
const LEAD_IN_DAYS = { d1: 220, h4: 60, h1: 10, primary: 14 };
const LIVE = { breakEvenTriggerR: 0.5, trailingArmTriggerR: 1.0, trailingDistanceFractionOfStop: 1.0, partialCloseEnabled: true, partialCloseFraction: 0.5, riskPct: 1 };

async function main() {
  const { getBacktestAccount, loadHistoricalRange, loadSymbolSpecs } = await import("./lib/market/backtest/historyLoader");
  const { runBacktest } = await import("./lib/market/backtest/backtestEngine");
  const { applyEarlyInvalidation } = await import("./lib/market/backtest/backtestInvalidation");
  const { toJournalEntries, DEFAULT_HYPOTHETICAL_EQUITY } = await import("./lib/market/backtest/backtestStats");
  const { getPerformanceStats } = await import("./lib/market/tradeJournal");
  const { londonBreakoutVariant, evaluateLondonBreakout } = await import("./lib/market/strategies/candidates");
  const { DEFAULT_REALISTIC_SPREAD_FRACTION } = await import("./lib/market/backtest/constants");
  const { PAIRS } = await import("./lib/market/types");
  type Pair = (typeof PAIRS)[number];

  const timeframe = "15m" as const;
  const { ALL_PAIRS } = await import("./lib/market/symbols");
  const wanted = ["GBP/USD", "EUR/USD", "USD/CAD", "AUD/USD", "AUD/JPY"];
  const pairs = ALL_PAIRS.filter((p) => wanted.includes(p));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type Variant = { name: string; evaluate: any };
  // The stop widened by `multiple`, the target left where the live strategy puts it.
  const widerStopKeepTarget =
    (multiple: number): Variant["evaluate"] =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (candles: any, pair: any, tf: any) => {
      const evaluation = evaluateLondonBreakout(candles, pair, tf);
      if (evaluation.status !== "signal") return evaluation;
      const sig = evaluation.signal;
      const sign = sig.direction === "long" ? 1 : -1;
      const widened = Math.abs(sig.entry - sig.stopLoss) * multiple;
      return { status: "signal" as const, signal: { ...sig, stopLoss: sig.entry - sign * widened } };
    };
  const variants: Variant[] = [
    { name: "London (live: stop at the far side)", evaluate: londonBreakoutVariant({}) },
    { name: "Stop x1.25, target 1.5x the new stop", evaluate: londonBreakoutVariant({ stopFraction: 1.25 }) },
    { name: "Stop x1.5, target 1.5x the new stop", evaluate: londonBreakoutVariant({ stopFraction: 1.5 }) },
    { name: "Stop x1.25, KEEP the live target", evaluate: widerStopKeepTarget(1.25) },
    { name: "Stop x1.5, KEEP the live target", evaluate: widerStopKeepTarget(1.5) },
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
    "USD/JPY": { contractSize: 100_000, point: 0.001 },
    "EUR/JPY": { contractSize: 100_000, point: 0.001 },
    "AUD/JPY": { contractSize: 100_000, point: 0.001 },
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
     console.log(`-- ${variant.name}`);
     // eslint-disable-next-line @typescript-eslint/no-explicit-any
     const combined: any[] = [];
     for (const only of pairs) {
      const realisticSim = {
        positionManagement: {
          breakEvenTriggerR: Number.POSITIVE_INFINITY,
          trailingArmTriggerR: Number.POSITIVE_INFINITY,
          trailingDistanceFractionOfStop: LIVE.trailingDistanceFractionOfStop,
          partialCloseEnabled: false,
        },
        partialCloseFraction: LIVE.partialCloseFraction,
        spreadFractionOfStop: DEFAULT_REALISTIC_SPREAD_FRACTION,
        specs,
      };
      const realisticSizing = { specs, equity: DEFAULT_HYPOTHETICAL_EQUITY, riskPct: LIVE.riskPct };

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const allResults: any[] = [];
      for (const pair of [only]) {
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
          evaluate: variant.evaluate,
          // London entries already are the bar close; "assume_fill" keeps each variant's own
          // targets, where "market_close" would re-base them all to one multiple.
          entryModel: "assume_fill",
          maxSpreadFractionOfStop: 0.1,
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
      row("  " + only, allResults);
      combined.push(...allResults);
     }
     // eslint-disable-next-line @typescript-eslint/no-explicit-any
     const statsAll = getPerformanceStats(toJournalEntries(combined, undefined, { specs, equity: DEFAULT_HYPOTHETICAL_EQUITY, riskPct: LIVE.riskPct }).entries);
     console.log("  ALL 5 PAIRS".padEnd(44) + String(statsAll.count).padStart(8) + `${statsAll.winRate.toFixed(1)}%`.padStart(10) + (statsAll.averageR?.toFixed(3) ?? "n/a").padStart(8) + (statsAll.profitFactor?.toFixed(2) ?? "n/a").padStart(14) + (statsAll.maxDrawdownR?.toFixed(2) ?? "n/a").padStart(9));
    }
  }

  console.log("\nRead it like this: a wider stop only earns a place if its profitFactor AND avgR beat the live row in BOTH windows, and maxDDR does not get worse.");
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
