"use client";

import { useMemo } from "react";
import { usePolledResource } from "@/lib/hooks/usePolledResource";
import { DEFAULT_MANUAL_IDEA_MIN_CONFIDENCE, selectManualIdeas } from "@/lib/market/manualIdeas";
import type { Pair, PredictionUpdate } from "@/lib/market/types";

/** Window event ManualTradeWidget listens for -- fills its pair/direction (and therefore its
 * suggested SL/TP) and scrolls it into view. Nothing is placed until the operator clicks. */
export const MANUAL_PREFILL_EVENT = "forex-ai:manual-prefill";
export interface ManualPrefillDetail {
  pair: Pair;
  direction: "long" | "short";
  /** The London card's tested plan pins these instead of the usual suggestion. */
  stopLoss?: number;
  takeProfit?: number;
}

const POLICY_POLL_MS = 30_000;

/**
 * "Manual ideas" box -- SMC setups from 60% up to the autopilot's own floor, which the
 * autopilot will not trade (see selectManualIdeas). Operator request, 2026-10-27: quick
 * short trades they want to take by hand without hunting pair by pair. Built only from
 * predictions the dashboard already has; the one extra read is the autopilot floor, so the
 * box always starts exactly where the autopilot stops.
 */
export function ManualIdeasPanel({ predictions }: { predictions: PredictionUpdate[] }) {
  const { data: policy } = usePolledResource<{ watchMinConfidence?: number }>(
    "execution-policy",
    () => fetch("/api/execution-policy").then((res) => res.json()),
    POLICY_POLL_MS
  );
  const autopilotFloor = policy?.watchMinConfidence ?? 80;
  const ideas = useMemo(() => selectManualIdeas(predictions, autopilotFloor), [predictions, autopilotFloor]);

  function load(pair: Pair, direction: "long" | "short") {
    window.dispatchEvent(new CustomEvent<ManualPrefillDetail>(MANUAL_PREFILL_EVENT, { detail: { pair, direction } }));
  }

  return (
    <section className="rounded-xl border border-amber-700/50 bg-amber-950/20 p-3.5">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-amber-400">
          Manual ideas {DEFAULT_MANUAL_IDEA_MIN_CONFIDENCE}–{autopilotFloor - 1}%
        </h2>
        <span className="text-[11px] text-amber-300/70">Autopilot won&apos;t take these -- your call, keep them small</span>
      </div>
      {ideas.length === 0 ? (
        <p className="text-xs text-zinc-500">Nothing in this range right now -- updates every 15 minutes.</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {ideas.map((idea) => (
            <li key={idea.pair} className="flex items-center justify-between gap-3 text-xs">
              <span className="flex items-center gap-2">
                <span className="font-semibold text-zinc-100">{idea.pair}</span>
                <span className={idea.direction === "long" ? "font-bold text-emerald-400" : "font-bold text-rose-400"}>
                  {idea.direction === "long" ? "BUY" : "SELL"}
                </span>
                <span className="text-zinc-300">{idea.confidence.toFixed(0)}%</span>
                <span className="text-zinc-500">
                  {idea.timeframe} · {idea.kind === "signal" ? "watch signal" : "near setup"}
                </span>
              </span>
              <button
                type="button"
                onClick={() => load(idea.pair, idea.direction)}
                className="shrink-0 rounded-md border border-amber-700/60 bg-amber-900/40 px-2 py-1 text-[11px] font-semibold text-amber-200 transition hover:bg-amber-800/50"
              >
                Load in Manual trade
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
