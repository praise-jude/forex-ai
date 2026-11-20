"use client";

import { usePolledResource } from "@/lib/hooks/usePolledResource";
import { formatPrice } from "@/lib/market/format";
import type { LondonPlan, LondonStatus } from "@/lib/market/londonRange";
import type { LondonVerdict, LondonVerdictKind } from "@/lib/market/londonVerdict";
import type { Pair } from "@/lib/market/types";
import { MANUAL_PREFILL_EVENT, type ManualPrefillDetail } from "./ManualIdeasPanel";

interface LondonPair {
  pair: Pair;
  status: LondonStatus;
  high: number | null;
  low: number | null;
  breakoutAt: number | null;
  autopilotTook: boolean;
  plan: LondonPlan | null;
  lots: number | null;
  sizingNote: string | null;
  /** Set when the plan is too big: the broker minimum, and what it would risk. */
  minLot: { lots: number; riskUsd: number; riskPct: number } | null;
  /** The take / skip / wait answer for this pair right now (londonVerdict.ts). */
  verdict?: LondonVerdict;
}

const VERDICT_STYLE: Record<LondonVerdictKind, string> = {
  take: "border-emerald-500/50 bg-emerald-500/15 text-emerald-200",
  autopilot: "border-sky-500/40 bg-sky-500/10 text-sky-200",
  wait: "border-zinc-500/40 bg-zinc-500/10 text-zinc-300",
  none: "border-zinc-500/40 bg-zinc-500/10 text-zinc-400",
  stale: "border-amber-500/50 bg-amber-500/10 text-amber-200",
  too_big: "border-amber-500/50 bg-amber-500/10 text-amber-200",
  late: "border-rose-500/50 bg-rose-500/10 text-rose-200",
};

const POLL_MS = 30_000;
const fetchLondon = async (): Promise<{ pairs: LondonPair[]; riskPct: number; stopMultiple?: number }> => (await fetch("/api/london-range", { cache: "no-store" })).json();
const time = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

const STATUS_TEXT: Record<LondonStatus, string> = {
  building: "Range still forming (until 8am)",
  waiting: "Waiting for a break",
  broke_up: "Broke UP",
  broke_down: "Broke DOWN",
  closed: "No break today",
};

/**
 * The London breakout for manual trading (lib/market/londonRange.ts): each pair's Asian range,
 * its break, and the tested plan -- stop at the far side of the range, target 1.5x -- loaded
 * into Manual trade in one tap. Says plainly when the autopilot already took the break, so the
 * same trade isn't doubled by hand.
 */
export function LondonRangeCard() {
  const { data } = usePolledResource("london-range", fetchLondon, POLL_MS);
  if (!data) return null;

  function loadTestedPlan(row: LondonPair, confirmText?: string) {
    if (!row.plan) return;
    if (confirmText && !window.confirm(confirmText)) return;
    window.dispatchEvent(
      new CustomEvent<ManualPrefillDetail>(MANUAL_PREFILL_EVENT, {
        detail: { pair: row.pair, direction: row.plan.direction, stopLoss: row.plan.stopLoss, takeProfit: row.plan.takeProfit },
      })
    );
  }

  return (
    <section className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-3.5">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-sky-300">🇬🇧 London breakout · tested plan</h2>
      <p className="mt-1 text-xs text-zinc-400">The overnight range, and the first break of it from 8am to noon. {data.stopMultiple && data.stopMultiple > 1 ? `Wider stop is ON: the stop is ${data.stopMultiple}× as far as the other side of the range,` : "Stop at the other side,"} target 1.5× the stop, {data.riskPct}% risk.</p>
      <div className="mt-2 flex flex-col gap-1.5">
        {data.pairs.map((row) => (
          <div key={row.pair} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-zinc-900/60 px-2.5 py-1.5 text-sm">
            <div className="flex flex-col">
              <span className="font-semibold text-zinc-100">
                {row.pair}{" "}
                <span className={row.status === "broke_up" ? "text-emerald-400" : row.status === "broke_down" ? "text-rose-400" : "text-zinc-400"}>
                  {STATUS_TEXT[row.status]}
                  {row.breakoutAt !== null ? ` at ${time(row.breakoutAt + 15 * 60_000)}` : ""}
                </span>
              </span>
              {row.high !== null && row.low !== null && (
                <span className="text-xs text-zinc-500">
                  Range {formatPrice(row.pair, row.low)} – {formatPrice(row.pair, row.high)}
                </span>
              )}
              {row.verdict && (
                <span className={`mt-1 inline-flex w-fit flex-col rounded border px-2 py-1 text-xs ${VERDICT_STYLE[row.verdict.kind]}`}>
                  <span className="font-semibold">{row.verdict.headline}</span>
                  {row.verdict.detail && <span className="opacity-90">{row.verdict.detail}</span>}
                </span>
              )}
              {row.autopilotTook && <span className="text-xs font-semibold text-sky-300">✓ Autopilot already took this break — don&apos;t double it by hand</span>}
              {!row.autopilotTook && row.plan && row.sizingNote && <span className="text-xs text-amber-300">Too big for autopilot: {row.sizingNote}</span>}
            </div>
            {!row.autopilotTook && row.plan && !row.sizingNote && (
              <button
                type="button"
                onClick={() =>
                  loadTestedPlan(
                    row,
                    row.verdict && (row.verdict.kind === "late" || row.verdict.kind === "stale")
                      ? `${row.verdict.headline}. ${row.verdict.detail ?? ""} Load the plan anyway?`
                      : undefined
                  )
                }
                className="rounded border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-xs font-semibold text-sky-200"
              >
                Use tested plan ({row.plan.direction === "long" ? "BUY" : "SELL"} {row.lots} lots)
              </button>
            )}
            {!row.autopilotTook && row.plan && row.sizingNote && row.minLot && (
              <button
                type="button"
                onClick={() =>
                  loadTestedPlan(
                    row,
                    `This trade is too big for your account: even ${row.minLot!.lots} lots risks $${row.minLot!.riskUsd.toFixed(2)} (${row.minLot!.riskPct.toFixed(1)}% of your account) if the stop is hit. Load it anyway?`
                  )
                }
                className="rounded border border-amber-500/50 bg-amber-500/10 px-2.5 py-1 text-xs font-semibold text-amber-200"
              >
                ⚠ Use anyway ({row.plan.direction === "long" ? "BUY" : "SELL"} {row.minLot.lots} lots · risks {row.minLot.riskPct.toFixed(1)}%)
              </button>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
