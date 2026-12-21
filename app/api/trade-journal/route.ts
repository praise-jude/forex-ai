import { PAIRS, type AccountKey, type MarketRegime, type Pair, type Session, type Timeframe } from "@/lib/market/types";
import {
  defaultCalibrationMinSamples,
  getConfidenceCalibration,
  getConfluenceBreakdown,
  getPerformanceBreakdown,
  getPerformanceStats,
  getSignalFunnelStats,
  getSignerBCalibration,
  tradeJournal,
  type JournalEntry,
  type PerformanceFilter,
  type PerformanceStats,
} from "@/lib/market/tradeJournal";
import { getOpenPositions, isAccountConfigured } from "@/lib/market/metaApiConnection";
import { positionStore } from "@/lib/market/positionStore";
import { getSlippageBreakdownByPair, getSlippagePoints, getSlippageStats } from "@/lib/market/slippage";
import { engineEdgeBreakdown, sessionEdgeBreakdown } from "@/lib/market/adaptiveEdge";
import { loadExecutionConfig } from "@/lib/market/executionConfig";
import { isEngineOn } from "@/lib/market/signalVisibility";
import { BREAKOUT_SIGNAL_ID_PREFIX } from "@/lib/market/strategies/candidates";
import { engineLabelFor } from "@/lib/market/engineLabel";
import { qualityBand, qualityForEntry } from "@/lib/market/tradeQuality";

const CONFLUENCE_ENGINES = ["smc", "mean_reversion", "trend_continuation"] as const;

export const runtime = "nodejs";

const TIMEFRAMES: Timeframe[] = ["5m", "15m", "30m", "1h", "4h", "1d"];
const SESSIONS: Session[] = ["asia", "london", "newyork", "off-session"];
const REGIMES: MarketRegime[] = [
  "news_driven",
  "breakout",
  "strong_uptrend",
  "strong_downtrend",
  "high_volatility",
  "low_volatility",
  "consolidation",
  "range",
];

function isPair(value: string | null): value is Pair {
  return PAIRS.includes(value as Pair);
}

function isTimeframe(value: string | null): value is Timeframe {
  return TIMEFRAMES.includes(value as Timeframe);
}

function isSession(value: string | null): value is Session {
  return SESSIONS.includes(value as Session);
}

function isRegime(value: string | null): value is MarketRegime {
  return REGIMES.includes(value as MarketRegime);
}

// All filters are optional -- an unfiltered request returns the full ledger's stats,
// same as the dashboard's default /journal view.
function filterFromParams(searchParams: URLSearchParams): PerformanceFilter {
  const filter: PerformanceFilter = {};
  const pair = searchParams.get("pair");
  const timeframe = searchParams.get("timeframe");
  const session = searchParams.get("session");
  const regime = searchParams.get("regime");
  const signerBAgreement = searchParams.get("signerBAgreement");

  if (isPair(pair)) filter.pair = pair;
  if (isTimeframe(timeframe)) filter.timeframe = timeframe;
  if (isSession(session)) filter.session = session;
  if (isRegime(regime)) filter.regime = regime;
  if (signerBAgreement === "true") filter.signerBAgreement = true;
  if (signerBAgreement === "false") filter.signerBAgreement = false;

  return filter;
}

// Every currently open position, across whichever accounts are configured -- summed
// into the journal's own "Trades" count so it reflects every trade this app has ever
// taken, not just the ones that have already closed (win/loss/R stats below still stay
// closed-trades-only, since an open position has no final outcome yet to score).
function openPositionCount(view: "live" | "demo"): number {
  const accounts: AccountKey[] = view === "demo" ? (isAccountConfigured("demo") ? ["demo"] : []) : ["live", ...(isAccountConfigured("demo") ? (["demo"] as const) : [])];
  return accounts.reduce((sum, accountKey) => sum + getOpenPositions(accountKey).length, 0);
}

/** Win rate and profit by quality-score band, so it is visible whether high scores really win more (display only). */
function qualityBreakdown(entries: (JournalEntry & { quality: number | null })[]): Record<string, PerformanceStats> {
  const buckets = new Map<string, JournalEntry[]>();
  for (const entry of entries) {
    if (entry.quality === null) continue;
    const band = qualityBand(entry.quality);
    buckets.set(band, [...(buckets.get(band) ?? []), entry]);
  }
  return Object.fromEntries([...buckets].map(([band, rows]) => [band, getPerformanceStats(rows)]));
}

function engineBreakdown(entries: (JournalEntry & { engine: string })[]): Record<string, PerformanceStats> {
  const buckets = new Map<string, JournalEntry[]>();
  for (const entry of entries) buckets.set(entry.engine, [...(buckets.get(entry.engine) ?? []), entry]);
  return Object.fromEntries([...buckets].map(([engine, rows]) => [engine, getPerformanceStats(rows)]));
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const filter = filterFromParams(searchParams);
  // ?account=demo shows the demo account's own trades; the default stays the real-money view. Scores
  // for sizing and risk rules elsewhere keep reading live() only (demo can never move them).
  const view: "live" | "demo" = searchParams.get("account") === "demo" ? "demo" : "live";
  // ?days=30 keeps only trades that closed in the last 30 days, so old trades from engines and pairs no longer in use cannot
  // hide how the current setup is doing. Every number and table below follows the same window.
  const daysParam = Number(searchParams.get("days"));
  const sinceMs = Number.isFinite(daysParam) && daysParam > 0 ? Date.now() - daysParam * 24 * 60 * 60 * 1000 : 0;
  const entries = (view === "demo" ? tradeJournal.all().filter((e) => e.account === "demo") : tradeJournal.live())
    .filter((e) => e.closedAt >= sinceMs)
    .map((e) => ({ ...e, engine: engineLabelFor(e), quality: qualityForEntry(e) }));
  const viewTrades = positionStore.all().filter((t) => (view === "demo" ? t.account === "demo" : t.account !== "demo"));
  // While only the London breakout trades (operator request 2026-11-11: "the ones that keep our
  // record on London breakout"), every score, table and slippage figure below covers its trades
  // alone, and the SMC-only tables come back empty so web and mobile hide them. `entries` (the
  // trade list) stays complete -- it is the history.
  const londonOnly = !CONFLUENCE_ENGINES.some(isEngineOn);
  const isLondon = (signalId: string) => signalId.startsWith(BREAKOUT_SIGNAL_ID_PREFIX);
  const scored = londonOnly ? entries.filter((e) => isLondon(e.signalId)) : entries;
  const slippagePoints = getSlippagePoints(londonOnly ? viewTrades.filter((t) => isLondon(t.signalId)) : viewTrades);
  const outcomes = tradeJournal.allSignalOutcomes();
  const edgeMinSamples = loadExecutionConfig("live").edgeMinSamples;

  return Response.json({
    entries,
    // The same trades the scores below are computed from. The equity curve must use these, not
    // `entries`: with London-only scoring the tiles read +0.17R / PF 2.02 while a curve over every
    // trade ever recorded (old SMC and demo trades included) read -11.68R, which looked like a loss.
    scoredEntries: scored,
    stats: getPerformanceStats(scored, filter),
    openCount: openPositionCount(view),
    account: view,
    // Signal-decision funnel (approved/rejected/expired/blocked) -- distinct from
    // `stats` above, which only ever scores real closed trades. See getSignalFunnelStats
    // and SignalOutcome's own doc comment in tradeJournal.ts for why these are kept
    // separate ("AI signal performance" vs "actual executed trade performance").
    signalFunnel: getSignalFunnelStats(londonOnly ? outcomes.filter((o) => isLondon(o.signalId)) : outcomes),
    // "Which pairs/sessions is my performance actually coming from" -- always computed
    // over the full unfiltered ledger (ignores `filter` above, same as signalFunnel),
    // since the point is to compare buckets against each other, not view one pre-picked.
    breakdownByPair: getPerformanceBreakdown(scored, "pair"),
    breakdownBySession: getPerformanceBreakdown(scored, "session"),
    // "Which market regime is my SMC strategy actually working in" -- effectively
    // SMC-only, see getPerformanceBreakdown's own doc comment. Also always over the
    // full unfiltered ledger, same reasoning as the breakdowns above.
    breakdownByRegime: londonOnly ? {} : getPerformanceBreakdown(entries, "regime"),
    // "Is the SMC engine or the mean-reversion range engine actually the one making
    // money" -- head-to-head, since they trade on genuinely different theses. Also
    // always over the full unfiltered ledger, same reasoning as the breakdowns above.
    // Grouped by the plain engine label (London, 4H, SMC, Range, Trend, Manual), so every trade is counted under one engine.
    breakdownBySource: engineBreakdown(entries),
    breakdownByQuality: qualityBreakdown(entries),
    // "Which confluences actually predict wins" -- see getConfluenceBreakdown's own doc
    // comment. Also always over the full unfiltered ledger, same reasoning as above. The
    // London breakout scores no confluences.
    breakdownByConfluence: londonOnly ? [] : getConfluenceBreakdown(entries),
    // "Is the broker filling me at a worse price than I asked for" -- sourced from
    // positionStore's execution ledger (requestedEntry/filledEntry), not tradeJournal --
    // a filled trade has real slippage the instant it fills, whether or not it has
    // closed yet, so this is a superset of (not scoped to) the closed-trade entries above.
    slippage: getSlippageStats(slippagePoints),
    slippageByPair: getSlippageBreakdownByPair(slippagePoints),
    // "Can I actually trust a 95% confidence signal" -- same measurement the web
    // /settings page already shows, now available to mobile too. calibrationMinSamples
    // is included alongside (not hardcoded client-side) so both platforms always agree
    // on the real threshold, including any CONFIDENCE_CALIBRATION_MIN_SAMPLES override.
    confidenceCalibration: londonOnly ? [] : getConfidenceCalibration(entries, defaultCalibrationMinSamples()),
    // "Is Signer B actually pulling its weight, or just rubber-stamping Signer A" --
    // see getSignerBCalibration's own doc comment. Shares the same min-samples
    // threshold as confidenceCalibration above, for a direct apples-to-apples scorecard.
    signerBCalibration: londonOnly ? [] : getSignerBCalibration(entries, defaultCalibrationMinSamples()),
    calibrationMinSamples: defaultCalibrationMinSamples(),
    // Adaptive sizing read-outs: the live multiplier + plain-English reason each
    // engine/session bucket currently produces (see adaptiveEdge.ts). Computed with the
    // same min-samples the execution path uses, so what the dashboard shows matches
    // what's actually applied to size. Always over the full unfiltered ledger. Breakout
    // trades are never resized by them (executionEngine.ts's plainSizing), so empty then.
    edgeByEngine: londonOnly ? {} : engineEdgeBreakdown(entries, { minSamples: edgeMinSamples }),
    edgeBySession: londonOnly ? {} : sessionEdgeBreakdown(entries, { minSamples: edgeMinSamples }),
  });
}
