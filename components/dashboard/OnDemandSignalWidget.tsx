"use client";

import { useEffect, useState } from "react";
import { PAIRS, type AnalysisJob, type Pair, type PairAnalysisResult, type PredictionUpdate, type Timeframe } from "@/lib/market/types";
import { executeSignalRequest, warnBeforeUnload, type ExecuteResponse } from "@/lib/market/executionClient";
import { describeExecuteResponse } from "./TradeProposalCard";
import { buildConfirmPhrase } from "@/lib/voice/grammar";
import { ON_DEMAND_TIMEFRAMES, TimeframeSelector } from "./TimeframeSelector";
import { PriceChart, type StreamSubscribe } from "./PriceChart";
import { AnalysisProgressScreen } from "./AnalysisProgressScreen";
import { AnalysisResultCard, qualifyingSignal } from "./AnalysisResultCard";
import { SignalWeakeningMonitor } from "./SignalWeakeningMonitor";
import { ExplainTradePanel, useExplainModes } from "./ExplainTradePanel";
import type { ManualPlan } from "./manualPlan";

/**
 * Pick any tracked pair, press Analyze Trade, and watch a real, multi-stage analysis
 * job (see lib/market/pairAnalysisJob.ts) run through market data -> structure -> SMC
 * -> Range Engine -> multi-timeframe -> consensus -> risk validation -> final decision,
 * every stage/percentage tied to genuine computation -- for when the operator wants a
 * one-off answer on a specific pair instead of waiting for the next candle close on the
 * main chart. A qualifying result can then be placed as a real trade via the same
 * publish-then-execute flow the rest of the app uses -- no separate execution path, and
 * nothing here can itself place an order (see pairAnalysisJob.ts's own Auto Pilot
 * boundary doc comment).
 */
interface OnDemandSignalWidgetProps {
  /** The main dashboard's live SSE stream, threaded through purely so this widget's own
   * embedded chart (see below) can tick live too, same as the main chart -- optional
   * (NO_STREAM below never delivers anything), so this widget works fine standalone
   * (e.g. in a future page without the main dashboard's stream) without a caller ever
   * having to supply it. */
  subscribeStream?: StreamSubscribe;
  /** The Manual trade widget's in-progress plan, so this chart also shows it as A -> B
   * with SL before it's placed (when it's for the pair checked here). */
  plan?: ManualPlan | null;
}

// Mirrors app/api/signals/evaluate/publish/route.ts's own MIN_CONFIDENCE_TO_PLACE -- kept
// as a second literal (not imported) since that constant lives in a server-only route
// module; the server is what actually enforces this, this is purely so the UI can match
// its behavior instead of offering a button the server would then reject.
const MIN_CONFIDENCE_TO_PLACE = 70;

const NO_STREAM: StreamSubscribe = () => () => {};

export function OnDemandSignalWidget({ subscribeStream = NO_STREAM, plan = null }: OnDemandSignalWidgetProps) {
  // Same shared Explain switch as the main chart, so A/B labels match everywhere.
  const [explainModes, setExplainModes] = useExplainModes();
  const [pair, setPair] = useState<Pair>(PAIRS[0]);
  const [timeframe, setTimeframe] = useState<Timeframe>("15m");
  const [analyzing, setAnalyzing] = useState(false);
  const [result, setResult] = useState<PairAnalysisResult | null>(null);
  const [failedJob, setFailedJob] = useState<AnalysisJob | null>(null);
  const [invalidated, setInvalidated] = useState(false);

  const [riskPct, setRiskPct] = useState(1);
  const [placing, setPlacing] = useState(false);
  const [placeResult, setPlaceResult] = useState<ExecuteResponse | null>(null);

  // Same default source Dashboard.tsx itself reads for a manual click -- so a risk %
  // typed here matches whatever the account is actually configured to risk per trade.
  useEffect(() => {
    fetch("/api/engine-mode")
      .then((res) => res.json())
      .then((body) => {
        if (typeof body?.riskPerTradePct === "number") setRiskPct(body.riskPerTradePct);
      })
      .catch(() => {});
  }, []);

  function analyze() {
    setResult(null);
    setFailedJob(null);
    setPlaceResult(null);
    setInvalidated(false);
    setAnalyzing(true);
  }

  // Registers this on-demand read as a real, tracked signal (journaled, notified --
  // exactly like one the live engine detects on its own) and then executes it through
  // the exact same /api/signals/{id}/execute route every other signal uses, including
  // every one of its risk checks (daily loss, correlation, price drift, spread,
  // sizing). No shortcut execution path exists here -- this only adds the "register an
  // on-demand read" step in front of the same execution the rest of the app already has.
  const placeTrade = async () => {
    if (!result) return;
    const signal = qualifyingSignal(result);
    if (!signal) return;
    setPlacing(true);
    setPlaceResult(null);
    // Covers BOTH network calls below (publish, then execute) -- see
    // executionClient.ts's warnBeforeUnload doc comment for why the publish call needs
    // this too, not just executeSignalRequest's own internal guard.
    window.addEventListener("beforeunload", warnBeforeUnload);
    try {
      const publishRes = await fetch("/api/signals/evaluate/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signal, regime: result.regime }),
      });
      if (!publishRes.ok) {
        setPlaceResult({ status: "network_error" });
        return;
      }
      const execResult = await executeSignalRequest(signal.id, buildConfirmPhrase(signal), riskPct);
      setPlaceResult(execResult);
    } catch {
      setPlaceResult({ status: "network_error" });
    } finally {
      setPlacing(false);
      window.removeEventListener("beforeunload", warnBeforeUnload);
    }
  };

  const qualified = result ? qualifyingSignal(result) : null;
  // Mirrors app/api/signals/evaluate/publish/route.ts's own MIN_CONFIDENCE_TO_PLACE --
  // the server enforces this regardless, but showing it here means a low-confidence
  // setup never even offers the button, instead of the operator clicking Place Trade
  // and being told no. Operator request (2026-09-19): only a qualifying setup at 70%+
  // confidence should be placeable from "Check a pair."
  const lowConfidence = qualified !== null && qualified.confidence < MIN_CONFIDENCE_TO_PLACE;
  const canPlaceTrade = qualified !== null && !lowConfidence && !invalidated && !placeResult;

  // PriceChart's forecast overlay (real entry/SL/TP lines, dotted projected path on a
  // qualifying signal) expects the older single-direction PredictionUpdate shape --
  // this just re-packages PairAnalysisResult's own already-real fields into that shape
  // (the winning side's real SignalEvaluation, the real regime, the real D1/H4/H1
  // slice of the 5-rung timeframe ladder) rather than computing anything new.
  const chartPrediction: PredictionUpdate | null = result
    ? {
        pair: result.pair,
        timeframe: result.timeframe,
        source: "smc",
        evaluation:
          (result.direction === "long" ? result.bullish : result.direction === "short" ? result.bearish : null) ??
          { status: "no_trade", reason: { code: "no_setup" } },
        time: result.time,
        regime: result.regime,
        trends: {
          d1: result.timeframeTrends.d1,
          h4: result.timeframeTrends.h4,
          h1: result.timeframeTrends.h1,
          d1Gap: null,
          h4Gap: null,
          h1Gap: null,
        },
      }
    : null;

  return (
    <div className="rounded-xl border border-white/10 bg-zinc-900 p-3.5">
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-zinc-400">Check a pair</h2>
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
        <TimeframeSelector value={timeframe} onChange={setTimeframe} timeframes={ON_DEMAND_TIMEFRAMES} />
        <button
          type="button"
          onClick={analyze}
          disabled={analyzing}
          className="rounded-lg bg-sky-500/15 px-3 py-1.5 text-sm font-semibold text-sky-400 transition hover:bg-sky-500/25 disabled:opacity-50"
        >
          {analyzing ? "Analyzing…" : "Analyze Trade"}
        </button>
      </div>

      {analyzing && (
        <div className="mt-2.5 rounded-lg border border-white/10 bg-zinc-800/60">
          <AnalysisProgressScreen
            pair={pair}
            timeframe={timeframe}
            onComplete={(job) => {
              setResult(job.result as PairAnalysisResult);
              setAnalyzing(false);
            }}
            onFailed={(job) => {
              setFailedJob(job);
              setAnalyzing(false);
            }}
          />
        </div>
      )}

      {failedJob && (
        <div className="mt-2.5 flex flex-col gap-1 rounded-lg border border-white/10 bg-zinc-800/60 p-3">
          <p className="text-sm font-extrabold text-rose-400">{failedJob.failReason === "stale_data" ? "STALE MARKET DATA" : "ANALYSIS FAILED"}</p>
          <p className="text-xs font-semibold text-amber-400">{failedJob.failMessage}</p>
        </div>
      )}

      {result && (
        <div className="mt-2.5">
          <div className="rounded-lg border border-white/10 bg-zinc-800/60 p-3">
            <AnalysisResultCard result={result} />
          </div>
          {qualified && (result.direction === "long" || result.direction === "short") && (
            <SignalWeakeningMonitor
              pair={pair}
              timeframe={timeframe}
              direction={result.direction}
              originalConfidence={qualified.confidence}
              onLevelChange={(level) => setInvalidated(level === "invalidated")}
            />
          )}
          {/* Same PriceChart the main dashboard uses -- draws the real entry/SL/TP
              price lines and, on a qualifying signal, the dotted "where it's projected
              to end up" forecast path to TP1/TP2, against this pair's actual candles.
              Nothing chart-specific is computed here; it's fed a real projection of
              this widget's own on-demand result (see chartPrediction above). */}
          <div className="mt-2.5 h-80 overflow-hidden rounded-lg border border-white/10">
            <PriceChart
              pair={pair}
              timeframe={timeframe}
              subscribeStream={subscribeStream}
              prediction={chartPrediction}
              explain={explainModes.explain}
              plan={plan}
            />
          </div>
          {/* The same beginner A/B/SL read as under the main chart, for the pair checked
              here -- the consensus card above is engine detail, this is the plain version. */}
          <div className="mt-2.5">
            <ExplainTradePanel
              pair={pair}
              timeframe={timeframe}
              prediction={chartPrediction}
              plan={plan}
              modes={explainModes}
              onModesChange={setExplainModes}
            />
          </div>
        </div>
      )}

      {lowConfidence && qualified && (
        <div className="mt-2.5 rounded-lg border border-amber-500/20 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-300">
          Blocked: this setup scored {qualified.confidence.toFixed(0)}% confidence, below the {MIN_CONFIDENCE_TO_PLACE}% floor for
          placing a trade this way.
        </div>
      )}

      {canPlaceTrade && (
        <div className="mt-2.5 flex items-center gap-2 border-t border-white/10 pt-2.5">
          <label className="flex items-center gap-1.5 text-xs text-zinc-400">
            Risk
            <input
              type="number"
              min={0.01}
              step={0.01}
              value={riskPct}
              onChange={(e) => {
                // Number(value) || riskPct previously discarded "0" (falsy) and reverted
                // to the stale value instead of accepting it -- Number.isFinite lets a
                // real 0% through while still rejecting non-numeric input.
                const parsed = Number(e.target.value);
                if (Number.isFinite(parsed)) setRiskPct(parsed);
              }}
              className="w-16 rounded border border-white/10 bg-zinc-800 px-1.5 py-1 text-zinc-100 outline-none focus:border-sky-500"
            />
            <span>% of equity</span>
          </label>
          <button
            type="button"
            onClick={placeTrade}
            disabled={placing}
            className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {placing ? "Placing order…" : "🟢 Place Trade"}
          </button>
        </div>
      )}
      {placing && (
        // Same reassurance as TradeProposalCard/ManualTradeWidget's busy state -- see
        // executionClient.ts's own comments on why reloading mid-request (not the slow
        // request itself) is the real cause of the blank "page couldn't load" crash screen.
        <p className="mt-1.5 text-[11px] text-zinc-500">This can take up to 20 seconds — please don&apos;t refresh the page.</p>
      )}

      {placeResult && <p className="mt-2 text-xs font-semibold text-zinc-300">{describeExecuteResponse(placeResult)}</p>}
    </div>
  );
}
