"use client";

import { useState } from "react";
import { usePolledResource } from "@/lib/hooks/usePolledResource";
import { PAIRS, type ExecutedTrade, type Pair, type PredictionUpdate, type Signal } from "@/lib/market/types";
import { predictionHeadline, predictionSubline } from "@/lib/market/predictionLabel";
import { describeNoTradeReason, pipelineStages, REGIME_LABEL, type PipelineStage } from "@/lib/market/noTradeReason";
import type { EvaluationLogEntry } from "@/lib/market/evaluationLog";
import { DirectionBadge } from "./DirectionBadge";
import { HEADLINE_TONE } from "./PredictionCard";

interface SignalsResponse {
  predictions: PredictionUpdate[];
  signals: Signal[];
  executedTrades: ExecutedTrade[];
  smcOn?: boolean;
}

type EngineSource = "smc" | "mean_reversion" | "trend_continuation";
const ENGINE_SOURCES: EngineSource[] = ["smc", "mean_reversion", "trend_continuation"];

const POLL_INTERVAL_MS = 10000;

/** The most recently-updated prediction for a pair and a specific engine (source),
 * across whichever of its concurrent timeframes last evaluated -- this panel is a
 * per-pair overview, not a per-timeframe drilldown (PredictionCard.tsx already covers
 * that for the selected pair/timeframe on the main dashboard). Source-aware since three
 * independent engines (SMC, rangeEngine.ts's mean-reversion engine, trendContinuationEngine.ts)
 * can all evaluate the same pair without one silently shadowing another's status. */
function latestForPair(predictions: PredictionUpdate[], pair: Pair, source: PredictionUpdate["source"]): PredictionUpdate | undefined {
  return predictions.filter((p) => p.pair === pair && p.source === source).sort((a, b) => b.time - a.time)[0];
}

const ENGINE_LABEL: Record<"smc" | "mean_reversion" | "trend_continuation", string> = { smc: "SMC", mean_reversion: "Range", trend_continuation: "Trend" };

/** The most recent execution attempt for a signal, if any -- a fired signal with no
 * match here simply hasn't been approved/auto-fired yet (e.g. Confirmation Mode
 * awaiting a click, or ANALYSIS mode where nothing auto-executes). Never fabricated. */
function executionFor(executedTrades: ExecutedTrade[], signalId: string): ExecutedTrade | undefined {
  return executedTrades.filter((t) => t.signalId === signalId).sort((a, b) => b.attemptedAt - a.attemptedAt)[0];
}

const STAGE_DOT: Record<PipelineStage["status"], string> = {
  pass: "bg-emerald-400",
  fail: "bg-rose-400",
  not_reached: "bg-zinc-600",
};
const STAGE_TEXT: Record<PipelineStage["status"], string> = {
  pass: "text-emerald-400",
  fail: "text-rose-400",
  not_reached: "text-zinc-600",
};

/** The stage-by-stage PASS/FAIL/NOT-REACHED breakdown behind the single-sentence
 * `describeNoTradeReason` text above it -- built from the exact same evaluation, just
 * showing which gates a candidate actually cleared before the one that held it, instead
 * of only the final blocking reason. See noTradeReason.ts's pipelineStages doc comment. */
function PipelineStrip({ stages }: { stages: PipelineStage[] }) {
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
      {stages.map((stage) => (
        <span key={stage.label} className={`flex items-center gap-1 text-[10px] ${STAGE_TEXT[stage.status]}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${STAGE_DOT[stage.status]}`} />
          {stage.label}
        </span>
      ))}
    </div>
  );
}

function timeAgo(ms: number): string {
  const diffMin = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (diffMin < 1) return "just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.round(diffHr / 24)}d ago`;
}

/** One past evaluation row -- same PipelineStrip the live card above uses, so a
 * historical entry reads identically to a live one, just timestamped. */
function HistoryEntryRow({ entry }: { entry: EvaluationLogEntry }) {
  return (
    <div className="rounded border border-white/5 bg-zinc-900/50 px-2 py-1.5">
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className={entry.status === "signal" ? "font-medium text-emerald-400" : "text-zinc-400"}>
          {entry.timeframe} — {entry.status === "signal" ? `${entry.signalTier?.replace("_", " ")} (${entry.signalConfidence?.toFixed(0)}%)` : "no trade"}
        </span>
        <span className="shrink-0 text-zinc-600">{timeAgo(entry.createdAt)}</span>
      </div>
      <PipelineStrip stages={entry.pipelineStages} />
    </div>
  );
}

/** On-demand (fetched only once expanded, never polled) browse of past evaluations for
 * this pair+engine -- backed by evaluationLog.ts's persisted history, distinct from the
 * live card above it (which only ever shows the LATEST evaluation, overwritten on the
 * next candle close). Answers "what did this signal actually go through an hour/a day
 * ago", which nothing else on the dashboard can. */
function HistoryToggle({ pair, source }: { pair: Pair; source: EngineSource }) {
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<EvaluationLogEntry[] | null>(null);
  const [loading, setLoading] = useState(false);

  async function toggle() {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    if (entries === null) {
      setLoading(true);
      try {
        const res = await fetch(`/api/evaluation-log?pair=${encodeURIComponent(pair)}&source=${source}&limit=10`);
        const body = (await res.json()) as { entries: EvaluationLogEntry[] };
        setEntries(body.entries);
      } catch {
        setEntries([]);
      } finally {
        setLoading(false);
      }
    }
  }

  return (
    <div className="mt-1.5">
      <button type="button" onClick={toggle} className="text-[11px] text-zinc-500 underline decoration-dotted hover:text-zinc-300">
        {open ? "Hide history" : "View history"}
      </button>
      {open && (
        <div className="mt-1.5 flex flex-col gap-1">
          {loading && <span className="text-[11px] text-zinc-500">Loading…</span>}
          {!loading && entries?.length === 0 && <span className="text-[11px] text-zinc-500">No history yet.</span>}
          {!loading && entries?.map((entry) => <HistoryEntryRow key={entry.id} entry={entry} />)}
        </div>
      )}
    </div>
  );
}

function ExecutionStatus({ trade }: { trade: ExecutedTrade | undefined }) {
  if (!trade) {
    return <span className="text-[11px] text-zinc-500">Not executed -- awaiting approval or a mode that auto-executes.</span>;
  }
  if (trade.status === "filled") {
    return <span className="text-[11px] text-emerald-400">✓ Executed -- filled @ {trade.filledEntry} ({trade.account})</span>;
  }
  if (trade.status === "rejected") {
    return <span className="text-[11px] text-rose-400">✗ Execution rejected -- {trade.rejectReason}</span>;
  }
  return <span className="text-[11px] text-amber-400">… Execution pending ({trade.account})</span>;
}

/**
 * All-pairs "why did/didn't AutoPilot trade" overview -- built entirely from data the
 * engine already computes (describeNoTradeReason, predictionHeadline) and /api/signals,
 * which already joins predictions/signals/executedTrades. Nothing new is invented here;
 * this only surfaces what already exists in one scannable place.
 */
function EngineRow({ pair, source, data }: { pair: Pair; source: EngineSource; data: SignalsResponse }) {
  const update = latestForPair(data.predictions, pair, source);
  // /api/signals leaves out an engine the operator switched off, so its row disappears.
  if (!update && source !== "smc") return null;
  if (!update) {
    return (
      <div className="rounded-lg border border-white/10 bg-zinc-800/60 px-3 py-2 text-sm text-zinc-500">
        <span className="w-14 shrink-0 text-[11px] font-medium text-zinc-400">{ENGINE_LABEL[source]}</span> — evaluating…
      </div>
    );
  }

  const evaluation = update.evaluation;
  const headline = predictionHeadline(evaluation);
  const subline = predictionSubline(evaluation);
  const signal = evaluation.status === "signal" ? evaluation.signal : null;
  const trade = signal ? executionFor(data.executedTrades, signal.id) : undefined;

  return (
    <div className="rounded-lg border border-white/10 bg-zinc-800/60 px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-14 shrink-0 text-[11px] font-medium text-zinc-400">{ENGINE_LABEL[source]}</span>
        <DirectionBadge tone={HEADLINE_TONE[headline]} label={headline} className="text-xs" />
        <span className="rounded-full bg-zinc-700/60 px-2 py-0.5 text-[11px] text-zinc-400">{REGIME_LABEL[update.regime]}</span>
        {signal && <span className="text-[11px] text-zinc-500">{signal.confidence.toFixed(0)}% confidence</span>}
      </div>
      {subline && <p className="mt-1 text-xs text-zinc-400">{subline}</p>}
      <p className="mt-1 text-xs text-zinc-400">
        {signal
          ? `Qualifying ${signal.tier.replace("_", " ")} setup on ${signal.timeframe}.`
          : evaluation.status === "no_trade"
            ? describeNoTradeReason(evaluation.reason, update.regime)
            : null}
      </p>
      <PipelineStrip stages={pipelineStages(evaluation, source)} />
      {signal && (
        <div className="mt-1">
          <ExecutionStatus trade={trade} />
        </div>
      )}
      <HistoryToggle pair={pair} source={source} />
    </div>
  );
}

export function SignalDiagnosticsPanel() {
  const { data } = usePolledResource<SignalsResponse>(
    "signals",
    () => fetch("/api/signals").then((res) => res.json()),
    POLL_INTERVAL_MS
  );

  if (!data) return <div className="text-sm text-zinc-500">Loading…</div>;

  // An engine that's off never evaluates, so SMC's row would sit at "evaluating…" forever.
  const sources = ENGINE_SOURCES.filter((source) =>
    source === "smc" ? data.smcOn !== false : data.predictions.some((p) => p.source === source)
  );
  if (sources.length === 0) {
    return (
      <p className="rounded-lg border border-white/10 bg-zinc-800/60 px-3 py-2 text-sm text-zinc-400">
        Only the breakouts trade now: London from 8am to noon Nigeria time (07:00–11:00 UTC) and, while its switch is on, Tokyo
        from 1am to 5am (00:00–04:00 UTC), on weekdays — see the readiness checklist on the dashboard, and the London check-in
        message after each morning window.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {PAIRS.map((pair) => (
        <div key={pair} className="flex flex-col gap-1">
          <span className="font-semibold text-zinc-200">{pair}</span>
          {sources.map((source) => (
            <EngineRow key={source} pair={pair} source={source} data={data} />
          ))}
        </div>
      ))}
    </div>
  );
}
