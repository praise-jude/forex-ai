import { config } from "dotenv";
config({ path: "./.env.local" });

// The wider-stop London backtest again, but on a SMALL account (2026-11-20). The first run sized every
// trade as if the account were $10,000, so no trade was ever too big for it. On a real ~$400 account the
// live autopilot SKIPS a breakout whose broker-minimum lot would risk more than the 2% cap
// (AUTOPILOT_MIN_LOT_MAX_RISK_PCT), and a stop 1.5x wider makes every minimum lot 1.5x riskier, so
// more breakouts would be skipped. This drops exactly those trades, with the same computeLotSize the
// live engine uses, and then compares the same five stops on what is LEFT.
//
// Read, per equity and window: "taken" (trades the account could really place), "skip%" (the share
// dropped for size), and totalR (avgR x taken) -- the number that decides growth, because a stop with a
// better average R but far fewer trades can still make less in total.
//
// Run:  npx tsx _backtest-london-wider-stop-small-account.ts
//       (METAAPI_TOKEN, METAAPI_ACCOUNT_ID and MT5_SYMBOL_SUFFIX in .env.local; optional
//        BACKTEST_EQUITIES="400,1000", BACKTEST_RISK_PCT=1, BACKTEST_MIN_LOT_CAP_PCT=2)

const DAY_MS = 24 * 60 * 60 * 1000;
const LEAD_IN_DAYS = { d1: 220, h4: 60, h1: 10, primary: 14 };
const LIVE = { breakEvenTriggerR: 0.5, trailingArmTriggerR: 1.0, trailingDistanceFractionOfStop: 1.0, partialCloseEnabled: true, partialCloseFraction: 0.5, riskPct: 1 };

async function main() {
  const { getBacktestAccount, loadHistoricalRange, loadSymbolSpecs } = await import("./lib/market/backtest/historyLoader");
  const { runBacktest } = await import("./lib/market/backtest/backtestEngine");
  const { applyEarlyInvalidation } = await import("./lib/market/backtest/backtestInvalidation");
  const { toJournalEntries } = await import("./lib/market/backtest/backtestStats");
  const { computeLotSize } = await import("./lib/market/positionSizing");
  const { pipSize } = await import("./lib/market/symbols");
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

  const EQUITIES = (process.env.BACKTEST_EQUITIES ?? "400,1000").split(",").map(Number);
  const RISK_PCT = Number(process.env.BACKTEST_RISK_PCT ?? 1);
  const MIN_LOT_CAP_PCT = Number(process.env.BACKTEST_MIN_LOT_CAP_PCT ?? 2);

  // AUD/USD close by bar time: a yen cross's pip value is converted to dollars the way the live engine
  // does (USD/JPY derived as the cross / its base's USD price, pipValue.ts). The backtest's own helper
  // treats yen as dollars, which would wrongly skip every AUD/JPY trade here.
  const audUsdAt = new Map<number, number>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const c of (seriesByPair.get("AUD/USD" as Pair)?.primary ?? []) as any[]) audUsdAt.set(c.time, c.close);
  const USD_BASE = new Set(["USD/JPY", "USD/CAD", "USD/CHF"]);

  // True when the live autopilot would place this signal on an account of `equity` dollars.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const wouldTake = (signal: any, equity: number): boolean => {
    const spec = specs!.get(signal.pair as Pair);
    if (!spec) return true;
    const quotePip = pipSize(signal.pair) * spec.contractSize;
    let pipValue = quotePip;
    if (USD_BASE.has(signal.pair)) pipValue = quotePip / signal.entry;
    else if (String(signal.pair).endsWith("/JPY")) {
      const audUsd = audUsdAt.get(signal.createdAt);
      if (!audUsd) return true; // no AUD/USD bar to convert with: keep the trade rather than guess
      pipValue = quotePip / (signal.entry / audUsd);
    }
    return !("skipped" in computeLotSize(signal, equity, RISK_PCT, spec, pipValue, false, MIN_LOT_CAP_PCT));
  };

  for (const equity of EQUITIES) {
  for (const lookbackDays of [90, 180]) {
    const windowStart = windowEnd - lookbackDays * DAY_MS;
    console.log(`\n=== $${equity} account, ${RISK_PCT}% risk, ${lookbackDays}-day window ===`);
    console.log("variant".padEnd(44) + "signals".padStart(8) + "taken".padStart(7) + "skip%".padStart(7) + "winRate".padStart(9) + "avgR".padStart(8) + "PF".padStart(7) + "maxDDR".padStart(8) + "totalR".padStart(8));
    console.log("-".repeat(44 + 8 + 7 + 7 + 9 + 8 + 7 + 8 + 8));

    for (const variant of variants) {
     console.log(`-- ${variant.name}`);
     // eslint-disable-next-line @typescript-eslint/no-explicit-any
     const combined: any[] = [];
     let signals = 0;
     let skipped = 0;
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
      const realisticSizing = { specs, equity, riskPct: LIVE.riskPct };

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
        for (const r of applyEarlyInvalidation(raw)) {
          if (r.evaluation.status === "signal") {
            signals++;
            if (!wouldTake(r.evaluation.signal, equity)) {
              skipped++;
              continue;
            }
          }
          allResults.push(r);
        }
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
     const statsAll = getPerformanceStats(toJournalEntries(combined, undefined, { specs, equity, riskPct: LIVE.riskPct }).entries);
     const taken = statsAll.count;
     const totalR = (statsAll.averageR ?? 0) * taken;
     console.log("  ALL 5 PAIRS".padEnd(44) + String(signals).padStart(8) + String(taken).padStart(7) + `${signals ? ((skipped / signals) * 100).toFixed(0) : 0}%`.padStart(7) + `${statsAll.winRate.toFixed(1)}%`.padStart(9) + (statsAll.averageR?.toFixed(3) ?? "n/a").padStart(8) + (statsAll.profitFactor?.toFixed(2) ?? "n/a").padStart(7) + (statsAll.maxDrawdownR?.toFixed(2) ?? "n/a").padStart(8) + totalR.toFixed(1).padStart(8));
    }
  }

  }
  console.log("\nRead it like this: a wider stop only earns a place if it beats the live row on avgR, PF AND totalR in BOTH windows at YOUR account size, with maxDDR no worse. totalR is what grows the account.");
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
