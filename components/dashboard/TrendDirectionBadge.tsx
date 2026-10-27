"use client";

import { usePolledResource } from "@/lib/hooks/usePolledResource";
import { lastHourMove, type ShortTermDirection } from "@/lib/market/shortTermMove";
import type { Candle, HigherTimeframeTrends, Pair } from "@/lib/market/types";

type BigDirection = "up" | "down" | "mixed";

// Majority of the same D1/H4/H1 EMA50/200 reads PredictionCard.tsx's own TrendsRow
// already shows individually -- this just consolidates them into one glanceable verdict
// instead of three. 2-of-3 agreeing wins; anything else (a genuine split, or any
// "neutral" reads pulling it apart) is honestly shown as MIXED rather than picking a
// side arbitrarily.
function bigDirection(trends: HigherTimeframeTrends): BigDirection {
  const values = [trends.d1, trends.h4, trends.h1];
  const bullish = values.filter((v) => v === "bullish").length;
  const bearish = values.filter((v) => v === "bearish").length;
  if (bullish >= 2) return "up";
  if (bearish >= 2) return "down";
  return "mixed";
}

const CONFIG: Record<BigDirection, { arrow: string; label: string; className: string }> = {
  up: { arrow: "▲", label: "UP", className: "border-emerald-800/60 bg-emerald-500/10 text-emerald-400" },
  down: { arrow: "▼", label: "DOWN", className: "border-rose-800/60 bg-rose-500/10 text-rose-400" },
  mixed: { arrow: "—", label: "MIXED", className: "border-white/10 bg-zinc-800/60 text-zinc-400" },
};

const SHORT_TERM: Record<ShortTermDirection, { arrow: string; label: string; className: string }> = {
  rising: { arrow: "▲", label: "rising", className: "text-emerald-400" },
  falling: { arrow: "▼", label: "falling", className: "text-rose-400" },
  flat: { arrow: "—", label: "flat", className: "text-zinc-400" },
};

const CANDLE_POLL_MS = 60_000;

/**
 * A single big, always-visible verdict for the currently selected pair -- pinned next to
 * the pair name (see Dashboard.tsx) so it's readable at a glance without opening the
 * prediction card. Purely a re-summary of real data this dashboard already computes and
 * shows elsewhere (D1/H4/H1 trend), never a new signal or a reason to trade on its own.
 *
 * Labeled "Big trend" with a separate last-hour chip since 2026-10-27: unlabeled, a red
 * DOWN next to a 15m chart that was clearly rallying read as the app contradicting itself,
 * when it was really a short-term bounce inside a higher-timeframe downtrend.
 */
export function TrendDirectionBadge({ pair, trends }: { pair: Pair; trends: HigherTimeframeTrends | undefined }) {
  const { data } = usePolledResource<{ candles?: Candle[] }>(
    `candles-15m-${pair}`,
    () => fetch(`/api/candles?pair=${encodeURIComponent(pair)}&timeframe=15m`).then((res) => res.json()),
    CANDLE_POLL_MS
  );
  const move = data?.candles ? lastHourMove(data.candles) : null;
  if (!trends && !move) return null;
  const config = trends ? CONFIG[bigDirection(trends)] : null;
  const shortTerm = move ? SHORT_TERM[move.direction] : null;

  return (
    <div className="flex items-center gap-2">
      {config && (
        <div
          className={`flex items-center gap-2 rounded-lg border px-3 py-1 ${config.className}`}
          title="Big trend: majority of D1/H4/H1 trend direction (2 of 3 agreeing)"
        >
          <span className="text-[10px] font-semibold uppercase tracking-wide opacity-80">Big trend</span>
          <span className="text-2xl leading-none">{config.arrow}</span>
          <span className="text-xs font-bold tracking-wide">{config.label}</span>
        </div>
      )}
      {move && shortTerm && (
        <span className={`text-xs font-semibold ${shortTerm.className}`} title="Price change over the last hour (15m candles)">
          Last hour {shortTerm.arrow} {shortTerm.label} ({move.pct >= 0 ? "+" : ""}
          {move.pct.toFixed(2)}%)
        </span>
      )}
    </div>
  );
}
