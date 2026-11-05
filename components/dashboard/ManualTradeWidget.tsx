"use client";

import { useEffect, useRef, useState } from "react";
import { PAIRS, type MarketRegime, type Pair, type Signal } from "@/lib/market/types";
import { executeSignalRequest, warnBeforeUnload, type ExecuteResponse } from "@/lib/market/executionClient";
import { buildConfirmPhrase } from "@/lib/voice/grammar";
import { decimals } from "@/lib/market/symbols";
import { formatPrice } from "@/lib/market/format";
import { describeManualTradePlan, describeRangePerformance, type RangePerformanceTone } from "@/lib/market/manualTradeSuggestion";
import { describeExecuteResponse } from "./TradeProposalCard";
import { MANUAL_PREFILL_EVENT, type ManualPrefillDetail } from "./ManualIdeasPanel";
import { MANUAL_PLAN_EVENT, SHOW_PLAN_ON_CHART_EVENT, type ManualPlan } from "./manualPlan";
import { usePolledResource } from "@/lib/hooks/usePolledResource";
import type { MarketNewsSnapshot } from "@/lib/market/marketNews";
import { fetchMarketNews, MARKET_NEWS_POLL_MS } from "./MarketNewsPanel";
import type { HabitsSnapshot } from "@/lib/market/tradingHabits";
import { fetchHabits, HABITS_POLL_MS } from "./HabitsCard";
import { TermHelp } from "./TradingWords";
import { MarketSigns } from "./MarketSigns";
import { checkTrade, type TradeCheck } from "@/lib/market/tradeCheck";
import type { JournalEntry } from "@/lib/market/tradeJournal";

interface ManualSignalResponse {
  signal?: Signal;
  error?: string;
  /** Plain-language reason, when the route sends one alongside a machine `error` code
   * (e.g. trend_disagreement) -- shown in preference to the code. */
  message?: string;
}

interface SuggestResponse {
  entry?: number;
  regime?: MarketRegime;
  confidence?: number | null;
  suggestionSource?: "structure" | "atr";
  stopLoss?: number;
  takeProfit?: number;
  error?: string;
}

// Mirrors lib/market/manualConfidenceCheck.ts's own MIN_CONFIDENCE_TO_PLACE_MANUAL --
// purely informational here (operator request, 2026-09-23: this panel is for placing a
// trade on the operator's own read of the market, so it never blocks on this number --
// only "Check a pair" enforces it server-side). Shown so there's still a real number in
// front of the operator before they click, never a reason the button is disabled.
const MIN_CONFIDENCE_TO_PLACE_MANUAL = 70;

interface RegimePerformance {
  count: number;
  winRate: number;
  profitFactor: number | null;
}

interface ManualPairStat {
  pair: Pair;
  count: number;
  winRate: number;
  averageR: number | null;
}

interface ManualPerformance {
  overall: { count: number; winRate: number; averageR: number | null };
  byPair: ManualPairStat[];
}

/** Real win rate/R for the operator's OWN manual trades, broken down by pair -- built
 * from the same raw journal entries the rest of the dashboard's breakdowns use
 * (getPerformanceBreakdown is server-only, so this is a small client-side equivalent
 * scoped to source === "manual" specifically, which that shared function's own
 * dimensions don't isolate in one pass). Sorted by count descending -- the pairs with
 * enough of a sample to actually mean something come first. Operator request,
 * 2026-09-19: "a good source before I place that trade" -- real evidence of what's
 * actually working, shown before the click, not a new metric invented for this. */
function summarizeManualPerformance(entries: JournalEntry[]): ManualPerformance {
  const manual = entries.filter((e) => e.context?.source === "manual");
  const byPairMap = new Map<Pair, JournalEntry[]>();
  for (const e of manual) {
    const bucket = byPairMap.get(e.pair);
    if (bucket) bucket.push(e);
    else byPairMap.set(e.pair, [e]);
  }
  const statsFor = (group: JournalEntry[]): { count: number; winRate: number; averageR: number | null } => {
    const count = group.length;
    const wins = group.filter((e) => e.profit > 0).length;
    const winRate = count === 0 ? 0 : (wins / count) * 100;
    const rValues = group.map((e) => e.rMultiple).filter((r): r is number => r !== null);
    const averageR = rValues.length === 0 ? null : rValues.reduce((sum, r) => sum + r, 0) / rValues.length;
    return { count, winRate, averageR };
  };
  const byPair = [...byPairMap.entries()]
    .map(([p, group]) => ({ pair: p, ...statsFor(group) }))
    .sort((a, b) => b.count - a.count);
  return { overall: statsFor(manual), byPair };
}

// Styling for describeRangePerformance's tone -- warning stays the original amber (a
// genuinely losing regime), neutral is a plain informational gray (no losses yet, or
// roughly breakeven), positive is emerald (this regime has actually been profitable).
// Never a block regardless of tone -- see describeRangePerformance's own doc comment.
const RANGE_PERFORMANCE_STYLE: Record<RangePerformanceTone, { icon: string; className: string }> = {
  warning: { icon: "⚠️", className: "border-amber-700/50 bg-amber-950/30 text-amber-300" },
  neutral: { icon: "ℹ️", className: "border-white/10 bg-zinc-800/50 text-zinc-300" },
  positive: { icon: "✅", className: "border-emerald-700/50 bg-emerald-950/30 text-emerald-300" },
};

/**
 * A trade the operator builds entirely by hand -- pair, direction, stop-loss, take-profit
 * -- independent of whether the SMC/range engines currently see a qualifying setup.
 * Two-step, same as every other manual execution path in this app: this only registers
 * the hand-entered trade as a real signal (via /api/signals/manual), then executes it
 * through the exact same /api/signals/{id}/execute route (and all its risk checks --
 * sizing, correlation, daily-loss, spread, price-drift) every other signal uses. Fills as
 * a market order at whatever the price is when Place Trade is clicked -- this app has no
 * limit-order concept, so there's no "entry" field here to fill in, only SL/TP. Always
 * executes immediately on click, regardless of the voice assistant's own mode -- see the
 * doc comment inline at the execute call for why this deliberately does NOT route through
 * voice's own announce-then-wait-for-confirmation flow the way an AI-detected signal does.
 */
const TRADE_CHECK_STYLE: Record<TradeCheck["tone"], string> = {
  good: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  warning: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  problem: "border-rose-500/30 bg-rose-500/10 text-rose-300",
};

export function ManualTradeWidget() {
  const [pair, setPair] = useState<Pair>(PAIRS[0]);
  const { data: news } = usePolledResource<MarketNewsSnapshot>("market-news", fetchMarketNews, MARKET_NEWS_POLL_MS);
  const newsWarning = news?.warnings[pair];
  const { data: habits } = usePolledResource<HabitsSnapshot>("habits", fetchHabits, HABITS_POLL_MS);
  const showWords = habits?.tools.words !== false;
  const [direction, setDirection] = useState<"long" | "short">("long");
  const [entry, setEntry] = useState<number | null>(null);
  const [stopLoss, setStopLoss] = useState("");
  const [takeProfit, setTakeProfit] = useState("");
  const [riskPct, setRiskPct] = useState(1);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [placeResult, setPlaceResult] = useState<ExecuteResponse | null>(null);
  const [regime, setRegime] = useState<MarketRegime | undefined>(undefined);
  const [confidence, setConfidence] = useState<number | null>(null);
  const [suggestionSource, setSuggestionSource] = useState<"structure" | "atr" | null>(null);
  const [rangePerformance, setRangePerformance] = useState<RegimePerformance | null>(null);
  const [manualPerformance, setManualPerformance] = useState<ManualPerformance | null>(null);
  const [defaultRiskPct, setDefaultRiskPct] = useState<number | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // Levels pinned by the London card's tested plan: the SL/TP suggestion below leaves them alone.
  const pinnedLevels = useRef<{ pair: Pair; direction: "long" | "short"; stopLoss: number; takeProfit: number } | null>(null);

  // ManualIdeasPanel's "Load in Manual trade" -- fills pair/direction (which re-runs the SL/TP
  // suggestion below) and brings this panel into view. Never places anything by itself.
  useEffect(() => {
    function onPrefill(event: Event) {
      const { pair: nextPair, direction: nextDirection, stopLoss: pinnedStop, takeProfit: pinnedTarget } = (event as CustomEvent<ManualPrefillDetail>).detail;
      if (!PAIRS.includes(nextPair)) return;
      setPair(nextPair);
      setDirection(nextDirection);
      if (pinnedStop !== undefined && pinnedTarget !== undefined) {
        pinnedLevels.current = { pair: nextPair, direction: nextDirection, stopLoss: pinnedStop, takeProfit: pinnedTarget };
        setStopLoss(pinnedStop.toFixed(decimals(nextPair)));
        setTakeProfit(pinnedTarget.toFixed(decimals(nextPair)));
      } else {
        pinnedLevels.current = null;
      }
      setError(null);
      setPlaceResult(null);
      rootRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    window.addEventListener(MANUAL_PREFILL_EVENT, onPrefill);
    return () => window.removeEventListener(MANUAL_PREFILL_EVENT, onPrefill);
  }, []);

  // Same default source OnDemandSignalWidget/Dashboard.tsx already read -- a risk % typed
  // here matches whatever the account is actually configured to risk per trade.
  useEffect(() => {
    fetch("/api/engine-mode")
      .then((res) => res.json())
      .then((body) => {
        if (typeof body?.riskPerTradePct === "number") {
          setRiskPct(body.riskPerTradePct);
          setDefaultRiskPct(body.riskPerTradePct);
        }
      })
      .catch(() => {});
  }, []);

  // Fetched once (not per pair/direction) -- this is the operator's OWN whole-account
  // track record for trading during a "range" regime, real and confirmed from a direct
  // review of the journal (2026-09-08): every significant loss on record landed on a
  // "range"-tagged trade, several times larger than the many small range-regime wins
  // around them. Never a block on placing the trade -- the operator explicitly wants
  // manual trading kept fully available; this only makes the real risk visible before
  // the click instead of only after, via breakdownByRegime (already computed server-side
  // for the Journal page's own "Performance by market regime" table).
  useEffect(() => {
    fetch("/api/trade-journal")
      .then((res) => res.json())
      .then((body: { breakdownByRegime?: Record<string, RegimePerformance>; entries?: JournalEntry[] }) => {
        const range = body.breakdownByRegime?.range;
        if (range && range.count > 0) setRangePerformance(range);
        if (body.entries) setManualPerformance(summarizeManualPerformance(body.entries));
      })
      .catch(() => {
        // Best-effort -- absence of this context just means no warning banner/performance
        // panel shows.
      });
  }, []);

  // Auto-fills a starting stop-loss/take-profit from this pair's own real recent
  // volatility (see manualTradeSuggestion.ts) whenever the pair or direction changes --
  // the operator's job is then just to glance at it and click Buy/Sell, not compute
  // levels from scratch, though both fields below stay ordinary editable inputs if they
  // want something different. Never overwrites a value while the request is in flight
  // for a pair/direction combo that's already been superseded (the `cancelled` guard) --
  // switching pairs quickly must not have an older suggestion land after a newer one.
  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- clears the old pair's reading while the new one loads, the external fetch below.
    setConfidence(null);
    setSuggestionSource(null);
    fetch(`/api/signals/manual/suggest?pair=${encodeURIComponent(pair)}&direction=${direction}`)
      .then((res) => res.json())
      .then((body: SuggestResponse) => {
        if (cancelled) return;
        if (typeof body.entry === "number") setEntry(body.entry);
        setRegime(body.regime);
        setConfidence(typeof body.confidence === "number" ? body.confidence : null);
        setSuggestionSource(body.suggestionSource ?? null);
        const pinned = pinnedLevels.current;
        if (pinned && pinned.pair === pair && pinned.direction === direction) return;
        if (typeof body.stopLoss === "number" && typeof body.takeProfit === "number") {
          const dp = decimals(pair);
          setStopLoss(body.stopLoss.toFixed(dp));
          setTakeProfit(body.takeProfit.toFixed(dp));
        }
      })
      .catch(() => {
        // Best-effort -- the operator can still type their own levels if this fails.
      });
    return () => {
      cancelled = true;
    };
  }, [pair, direction]);

  const placeTrade = async () => {
    setError(null);
    setPlaceResult(null);
    const stopLossNum = Number(stopLoss);
    const takeProfitNum = Number(takeProfit);
    if (!stopLoss || !Number.isFinite(stopLossNum)) {
      setError("Enter a stop-loss price.");
      return;
    }
    if (!takeProfit || !Number.isFinite(takeProfitNum)) {
      setError("Enter a take-profit price.");
      return;
    }

    setSubmitting(true);
    // Covers BOTH network calls below (register, then execute) -- see
    // executionClient.ts's warnBeforeUnload doc comment for why the registration call
    // needs this too, not just executeSignalRequest's own internal guard.
    window.addEventListener("beforeunload", warnBeforeUnload);
    try {
      const buildRes = await fetch("/api/signals/manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pair, direction, stopLoss: stopLossNum, takeProfit: takeProfitNum }),
      });
      const body = (await buildRes.json()) as ManualSignalResponse;
      if (!buildRes.ok || !body.signal) {
        setError(body.message ?? body.error ?? "Couldn't place that trade.");
        return;
      }

      // Always executes immediately on click -- this used to branch into the voice
      // assistant's own announce-then-wait-for-"yes" flow when voice mode was on, but
      // that produced a confusing, silent-feeling two-step interaction that directly
      // contradicted this panel's whole point ("pick a pair, click Buy/Sell, done").
      // Confirmed as a real problem live: a real Sell attempt registered successfully
      // (a pending context row exists) but never executed, because voice mode being on
      // by default routed it into that wait-for-confirmation state instead. A hand-built
      // manual trade is already the operator's own explicit, deliberate decision -- it
      // doesn't need a second confirmation gate the way an AI-detected signal does.
      const execResult = await executeSignalRequest(body.signal.id, buildConfirmPhrase(body.signal), riskPct);
      setPlaceResult(execResult);
      if (execResult.status === "filled") {
        setStopLoss("");
        setTakeProfit("");
      }
    } catch {
      setError("Couldn't reach the server -- check your connection and try again.");
    } finally {
      setSubmitting(false);
      window.removeEventListener("beforeunload", warnBeforeUnload);
    }
  };

  // Publishes the plan for the dashboard chart (A -> B with SL) and ExplainTradePanel,
  // so it's drawn and explained before anything is placed -- see manualPlan.ts. Cleared
  // (null) whenever the fields don't make a complete plan, and on unmount.
  const stopLossNum = Number(stopLoss);
  const takeProfitNum = Number(takeProfit);
  const planComplete = entry !== null && stopLoss !== "" && takeProfit !== "" && Number.isFinite(stopLossNum) && Number.isFinite(takeProfitNum);
  useEffect(() => {
    const plan: ManualPlan | null = planComplete
      ? { pair, direction, entry: entry as number, stopLoss: stopLossNum, takeProfit: takeProfitNum, confidence }
      : null;
    window.dispatchEvent(new CustomEvent<ManualPlan | null>(MANUAL_PLAN_EVENT, { detail: plan }));
  }, [planComplete, pair, direction, entry, stopLossNum, takeProfitNum, confidence]);
  useEffect(() => () => void window.dispatchEvent(new CustomEvent<ManualPlan | null>(MANUAL_PLAN_EVENT, { detail: null })), []);

  // Real, live confidence for this exact pair/direction (see manualConfidenceCheck.ts) --
  // null means no engine currently has a qualifying signal this direction at all.
  // Informational only -- never disables the button, see MIN_CONFIDENCE_TO_PLACE_MANUAL's
  // own doc comment above.
  const lowConfidence = confidence === null || confidence < MIN_CONFIDENCE_TO_PLACE_MANUAL;

  // Mirrors lib/market/riskOverride.ts's own ceiling exactly -- the server is what
  // actually enforces this (a value above it gets silently capped there), so showing
  // the same limit here means the operator sees why, instead of submitting a number and
  // having less risk applied than they typed with no visible explanation.
  const RISK_MAX_OVERRIDE_MULTIPLE = 3;
  const RISK_ABSOLUTE_CEILING_PCT = 2;
  const riskCeiling = defaultRiskPct !== null ? Math.min(defaultRiskPct * RISK_MAX_OVERRIDE_MULTIPLE, RISK_ABSOLUTE_CEILING_PCT) : RISK_ABSOLUTE_CEILING_PCT;
  const riskExceedsCeiling = riskPct > riskCeiling;
  const tradeCheck =
    habits?.tools.tradeCheck !== false && entry !== null && stopLoss !== "" && takeProfit !== ""
      ? checkTrade({ direction, entry, stopLoss: stopLossNum, takeProfit: takeProfitNum, equity: habits?.equity ?? null, riskPct: Math.min(riskPct, riskCeiling) })
      : null;

  return (
    <div ref={rootRef} className="rounded-xl border border-white/10 bg-zinc-900 p-3.5">
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-zinc-400">Manual trade</h2>
      <p className="mb-2.5 text-xs text-zinc-500">
        Place a trade you decide on yourself, whether or not the AI currently sees a qualifying setup. Pick a pair and Buy/Sell --
        the AI fills in a suggested stop-loss and take-profit for you (based on this pair&rsquo;s own recent volatility), which you
        can leave as-is or edit before placing. Fills at the current market price; still goes through every safety check (daily
        loss limit, correlation, spread, sizing) a signal-based trade does.
      </p>

      {manualPerformance && manualPerformance.overall.count > 0 && (
        <div className="mb-2.5 rounded-lg border border-white/10 bg-zinc-800/50 px-3 py-2">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Your manual trade record</p>
          <p className="mt-0.5 text-xs text-zinc-300">
            {manualPerformance.overall.count} trade{manualPerformance.overall.count === 1 ? "" : "s"} ·{" "}
            {manualPerformance.overall.winRate.toFixed(0)}% win
            {manualPerformance.overall.averageR !== null && (
              <> · {manualPerformance.overall.averageR >= 0 ? "+" : ""}{manualPerformance.overall.averageR.toFixed(2)}R avg</>
            )}
          </p>
          {(() => {
            const thisPair = manualPerformance.byPair.find((p) => p.pair === pair);
            if (!thisPair || thisPair.count === 0) return null;
            return (
              <p className="mt-1 text-[11px] text-zinc-500">
                {pair} specifically: {thisPair.count} trade{thisPair.count === 1 ? "" : "s"}, {thisPair.winRate.toFixed(0)}% win
                {thisPair.averageR !== null && (
                  <>
                    , {thisPair.averageR >= 0 ? "+" : ""}
                    {thisPair.averageR.toFixed(2)}R avg
                  </>
                )}
              </p>
            );
          })()}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <select
          value={pair}
          onChange={(e) => setPair(e.target.value as Pair)}
          className="rounded-lg border border-white/10 bg-zinc-800 px-2.5 py-1.5 text-sm text-zinc-100"
        >
          {PAIRS.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
        <div className="flex overflow-hidden rounded-lg border border-white/10">
          <button
            type="button"
            onClick={() => setDirection("long")}
            className={`px-3 py-1.5 text-sm font-semibold transition ${
              direction === "long" ? "bg-emerald-600 text-white" : "bg-zinc-800 text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Buy
          </button>
          <button
            type="button"
            onClick={() => setDirection("short")}
            className={`px-3 py-1.5 text-sm font-semibold transition ${
              direction === "short" ? "bg-rose-600 text-white" : "bg-zinc-800 text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Sell
          </button>
        </div>
      </div>

      {/* A plain price readout instead of a full live chart here -- this panel used to
          embed one so the operator could read the current price off it, but the
          AI-suggested SL/TP below already resolves that same price server-side, so the
          chart was pure extra background load (its own candle fetch, its own SSE
          handling) duplicating what the main dashboard chart and Check-a-pair already
          show, for no remaining purpose once auto-suggest existed. Confirmed real user
          report of intermittent page-load failures specifically since this panel was
          added -- removing the redundant chart instance is a direct, concrete reduction
          in what a page visit here actually has to load. */}
      {entry !== null && (
        <p className="mt-2.5 text-xs text-zinc-400">
          Current price: <span className="font-semibold text-zinc-200 tabular-nums">{formatPrice(pair, entry)}</span>
        </p>
      )}

      {/* Real, journal-backed warning -- never a block (the operator explicitly wants
          manual trading kept fully available as their own choice), just the actual risk
          made visible before the click. Only shown when BOTH are true: this pair is
          genuinely in a range regime right now (not a guess -- the same predictionStore
          read the dashboard's own trend badge uses) AND there's enough range-regime
          history on record to say something real about it. */}
      {regime === "range" && rangePerformance && (() => {
        const narrative = describeRangePerformance(pair, rangePerformance);
        const style = RANGE_PERFORMANCE_STYLE[narrative.tone];
        return (
          <p className={`mt-2.5 rounded-lg border px-3 py-2 text-xs ${style.className}`}>
            {style.icon} {narrative.text}
          </p>
        );
      })()}

      {/* The plain-language "just look and click" summary -- recomputed live from
          whatever's actually in the fields below (the AI's own suggestion by default,
          or the operator's own edit), so it never describes a plan that's out of sync
          with what Place Buy/Sell would actually submit. */}
      {entry !== null && Number.isFinite(Number(stopLoss)) && Number.isFinite(Number(takeProfit)) ? (
        <div className="mt-2.5 flex flex-col gap-2">
          <p className="rounded-lg border border-sky-800/60 bg-sky-950/30 px-3 py-2 text-sm text-sky-200">
            {describeManualTradePlan(pair, direction, entry, Number(stopLoss), Number(takeProfit))}
          </p>
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent<{ pair: Pair }>(SHOW_PLAN_ON_CHART_EVENT, { detail: { pair } }))}
            className="self-start rounded-md border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-xs font-medium text-sky-300 hover:bg-sky-500/20"
          >
            Explain on chart (A → B)
          </button>
        </div>
      ) : (
        <p className="mt-1 text-[11px] text-zinc-500">
          Stop-loss and take-profit below are AI-suggested from this pair’s recent volatility -- review or edit before placing.
        </p>
      )}
      <p className="mt-1 text-[11px] text-zinc-500">
        {suggestionSource === "structure"
          ? "Suggested levels are the real detected setup's own stop/target, not a generic estimate."
          : "Suggested levels are a volatility-based estimate (no live setup detected yet in this direction)."}
      </p>

      <div className="mt-2.5 flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-xs text-zinc-400">
          <span>
            Stop-loss
            {showWords && <TermHelp term="stopLoss" />}
          </span>
          <input
            type="number"
            step="any"
            value={stopLoss}
            onChange={(e) => setStopLoss(e.target.value)}
            placeholder="price"
            className="w-28 rounded border border-white/10 bg-zinc-800 px-1.5 py-1 text-zinc-100 outline-none focus:border-sky-500"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-zinc-400">
          <span>
            Take-profit
            {showWords && <TermHelp term="takeProfit" />}
          </span>
          <input
            type="number"
            step="any"
            value={takeProfit}
            onChange={(e) => setTakeProfit(e.target.value)}
            placeholder="price"
            className="w-28 rounded border border-white/10 bg-zinc-800 px-1.5 py-1 text-zinc-100 outline-none focus:border-sky-500"
          />
        </label>
        {/* Quick TP: target at the same distance as the stop (1:1), so it's reached far
            more often -- smaller but more frequent wins (operator request 2026-10-31). */}
        <button
          type="button"
          disabled={entry === null || !Number.isFinite(Number(stopLoss)) || stopLoss === ""}
          onClick={() => {
            if (entry === null) return;
            const distance = Math.abs(entry - Number(stopLoss));
            if (!(distance > 0)) return;
            setTakeProfit((direction === "long" ? entry + distance : entry - distance).toFixed(decimals(pair)));
          }}
          title="Set take-profit at the same distance as the stop loss (1:1) -- hit more often, smaller win"
          className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-xs font-semibold text-amber-300 hover:bg-amber-500/20 disabled:opacity-40"
        >
          ⚡ Quick TP (1:1)
        </button>
        <label className="flex flex-col gap-1 text-xs text-zinc-400">
          <span>
            Risk
            {showWords && <TermHelp term="riskPercent" alignRight />}
          </span>
          <div className="flex items-center gap-1.5">
            <input
              type="number"
              min={0.01}
              max={riskCeiling}
              step={0.01}
              value={riskPct}
              onChange={(e) => setRiskPct(Number(e.target.value) || riskPct)}
              className={`w-16 rounded border bg-zinc-800 px-1.5 py-1 text-zinc-100 outline-none focus:border-sky-500 ${
                riskExceedsCeiling ? "border-amber-600" : "border-white/10"
              }`}
            />
            <span className="text-zinc-500">% of equity</span>
          </div>
          {riskExceedsCeiling && (
            <span className="text-[11px] font-semibold text-amber-400">Will be capped to {riskCeiling.toFixed(2)}% when placed.</span>
          )}
        </label>
        {habits?.tools.marketSigns !== false && <MarketSigns pair={pair} direction={direction} />}
        {tradeCheck && (
          <div className={`w-full rounded-lg border px-2.5 py-1.5 text-sm ${TRADE_CHECK_STYLE[tradeCheck.tone]}`}>
            <p className="font-semibold">
              {tradeCheck.message}
              {showWords && <TermHelp term="rewardToRisk" />}
            </p>
            {tradeCheck.money && (
              <>
                <p>{tradeCheck.money}</p>
                <p className="text-[11px] opacity-80">Before spread. A wide stop can risk more, because the broker has a smallest trade size.</p>
              </>
            )}
          </div>
        )}
        {newsWarning && <p className="w-full rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-sm font-semibold text-rose-300">{newsWarning}</p>}
        {habits?.warning && <p className="w-full rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-sm font-semibold text-amber-300">{habits.warning}</p>}
        <button
          type="button"
          onClick={placeTrade}
          disabled={submitting}
          className={`rounded-lg px-3 py-1.5 text-xs font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-50 ${
            direction === "long" ? "bg-emerald-600 hover:bg-emerald-500" : "bg-rose-600 hover:bg-rose-500"
          }`}
        >
          {submitting ? "Placing order…" : direction === "long" ? "🟢 Place Buy" : "🔴 Place Sell"}
        </button>
      </div>
      {lowConfidence && (
        <p className="mt-1.5 text-[11px] font-semibold text-amber-400">
          {confidence === null
            ? `No engine currently has a qualifying ${direction} setup on ${pair} right now -- your own call.`
            : `Live confidence for this ${direction} setup is ${confidence.toFixed(0)}%, below the ${MIN_CONFIDENCE_TO_PLACE_MANUAL}% floor -- your own call.`}
        </p>
      )}
      {!lowConfidence && confidence !== null && (
        <p className="mt-1.5 text-[11px] font-semibold text-emerald-400">Live confidence: {confidence.toFixed(0)}%</p>
      )}
      {submitting && (
        // Same reassurance as TradeProposalCard's busy state -- see executionClient.ts's
        // own comments on why reloading mid-request (not the slow request itself) is the
        // real cause of the blank "page couldn't load" crash screen.
        <p className="mt-1.5 text-[11px] text-zinc-500">This can take up to 20 seconds — please don&apos;t refresh the page.</p>
      )}

      {error && <p className="mt-2 text-xs font-semibold text-amber-400">{error}</p>}
      {placeResult && <p className="mt-2 text-xs font-semibold text-zinc-300">{describeExecuteResponse(placeResult)}</p>}
    </div>
  );
}
