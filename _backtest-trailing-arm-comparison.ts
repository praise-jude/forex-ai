// Real-data comparison, same convention as _backtest-gate-comparison.ts: answers
// "does raising TRAILING_ARM_TRIGGER_R from 1.0 to 2.0 (2026-09-19's live change,
// made off mechanical reasoning + a 208-trade live-data diagnosis, not yet backtested)
// actually improve expectancy, or was the reasoning wrong?" with real historical data
// instead of trusting the theory alone. ALWAYS runs in "realistic" mode -- the
// idealized simulateOutcome doesn't model break-even/trailing/partial-close at all, so
// this is the only mode that can answer the question being asked here.
import { config } from "dotenv";
config({ path: "./.env.local" });

const DAY_MS = 24 * 60 * 60 * 1000;
const LEAD_IN_DAYS = { d1: 220, h4: 40, h1: 10, primary: 3 };

async function main() {
  const { getBacktestAccount, loadHistoricalRange, loadSymbolSpecs } = await import("./lib/market/backtest/historyLoader");
  const { runBacktest } = await import("./lib/market/backtest/backtestEngine");
  const { applyEarlyInvalidation } = await import("./lib/market/backtest/backtestInvalidation");
  const { toJournalEntries, DEFAULT_HYPOTHETICAL_EQUITY } = await import("./lib/market/backtest/backtestStats");
  const { getPerformanceStats } = await import("./lib/market/tradeJournal");
  const { loadExecutionConfig } = await import("./lib/market/executionConfig");
  const { DEFAULT_REALISTIC_SPREAD_FRACTION } = await import("./lib/market/backtest/constants");
  const { PAIRS } = await import("./lib/market/types");
  type Pair = (typeof PAIRS)[number];

  const timeframe = "15m" as const;
  const pairs = PAIRS;
  const liveConfig = loadExecutionConfig("live");

  const variants: { name: string; trailingArmTriggerR: number }[] = [
    { name: "OLD (trailing arms at 1.0R -- live before 2026-09-19)", trailingArmTriggerR: 1.0 },
    { name: "NEW (trailing arms at 2.0R -- live as of 2026-09-19)", trailingArmTriggerR: 2.0 },
  ];

  const account = await getBacktestAccount();
  console.error("fetching real symbol specs...");
  const specs = await loadSymbolSpecs(account, pairs);

  for (const lookbackDays of [90, 180]) {
    console.error(`\n=== ${lookbackDays}-day window ===`);
    const windowEnd = Date.now();
    const windowStart = windowEnd - lookbackDays * DAY_MS;

    const seriesByPair = new Map<Pair, { primary: unknown[]; h1: unknown[]; h4: unknown[]; d1: unknown[] }>();
    for (const pair of pairs) {
      const primary = await loadHistoricalRange(account, pair, timeframe, new Date(windowStart - LEAD_IN_DAYS.primary * DAY_MS), new Date(windowEnd));
      const h1 = await loadHistoricalRange(account, pair, "1h", new Date(windowStart - LEAD_IN_DAYS.h1 * DAY_MS), new Date(windowEnd));
      const h4 = await loadHistoricalRange(account, pair, "4h", new Date(windowStart - LEAD_IN_DAYS.h4 * DAY_MS), new Date(windowEnd));
      const d1 = await loadHistoricalRange(account, pair, "1d", new Date(windowStart - LEAD_IN_DAYS.d1 * DAY_MS), new Date(windowEnd));
      seriesByPair.set(pair, { primary, h1, h4, d1 });
    }
    console.error(`loaded ${pairs.length} pairs`);

    console.log(
      "variant".padEnd(55) + "trades".padStart(8) + "winRate".padStart(10) + "avgR".padStart(8) + "profitFactor".padStart(14) + "maxDDR".padStart(9)
    );
    console.log("-".repeat(55 + 8 + 10 + 8 + 14 + 9));

    for (const variant of variants) {
      const realisticSim = {
        positionManagement: {
          breakEvenTriggerR: liveConfig.breakEvenTriggerR,
          trailingArmTriggerR: variant.trailingArmTriggerR,
          trailingDistanceFractionOfStop: liveConfig.trailingDistanceFractionOfStop,
          partialCloseEnabled: liveConfig.partialCloseEnabled,
        },
        partialCloseFraction: liveConfig.partialCloseFraction,
        spreadFractionOfStop: DEFAULT_REALISTIC_SPREAD_FRACTION,
        specs,
      };
      const realisticSizing = { specs, equity: DEFAULT_HYPOTHETICAL_EQUITY, riskPct: liveConfig.riskPerTradePct };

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
        });
        allResults.push(...applyEarlyInvalidation(raw));
      }

      const converted = toJournalEntries(allResults, undefined, realisticSizing);
      const stats = getPerformanceStats(converted.entries);
      const pf = stats.profitFactor === null ? "n/a" : stats.profitFactor.toFixed(2);
      const avgR = stats.averageR === null ? "n/a" : stats.averageR.toFixed(3);
      const maxDD = stats.maxDrawdownR === null ? "n/a" : stats.maxDrawdownR.toFixed(2);

      console.log(
        variant.name.padEnd(55) + String(stats.count).padStart(8) + `${stats.winRate.toFixed(1)}%`.padStart(10) + avgR.padStart(8) + pf.padStart(14) + maxDD.padStart(9)
      );
    }
  }

  console.log("\ndone.");
}

main().catch((err) => {
  console.error("FATAL:", err);
  process.exit(1);
});
