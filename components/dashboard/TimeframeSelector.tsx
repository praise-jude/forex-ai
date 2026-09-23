"use client";

import type { Timeframe } from "@/lib/market/types";

// 15m/30m/1h have their own always-on LIVE SMC signal engine (see SIGNAL_TIMEFRAMES in
// metaApiConnection.ts) -- the only timeframes predictions ever arrive for over SSE, so
// this stays the default and the only set PredictionCard can show a real live read for.
// 5m is excluded here too: no engine, live or on-demand, evaluates it at all. Exported
// (not just ON_DEMAND_TIMEFRAMES) so PredictionCard can tell "genuinely no signal right
// now" apart from "this timeframe never streams a live signal at all" -- see its own
// doc comment on why that distinction matters once 4h/1d became selectable on the main
// dashboard chart too (operator request, 2026-09-23).
export const LIVE_TIMEFRAMES: Timeframe[] = ["15m", "30m", "1h"];

// 4h/1d don't run live (a 2026-09-01 production incident -- a real MetaApi
// subscription-downgrade storm -- is why their live streaming was removed, see
// higherTimeframeRefresh.ts), but a one-off ON-DEMAND analysis (e.g. "Check a pair")
// can still run its real evaluation on them: candleStore already keeps 4h/1d data
// fresh via periodic REST polling for the D1/H4 trend-context display, and a single
// on-demand read adds no new subscription cost. Deliberately NOT the default -- only a
// caller that actually triggers a fresh on-demand job per selection (not one reading a
// live SSE stream keyed by timeframe) should pass this in. Must match
// app/api/signals/analyze/route.ts's own ANALYZABLE_TIMEFRAMES. Operator request,
// 2026-09-19.
export const ON_DEMAND_TIMEFRAMES: Timeframe[] = ["15m", "30m", "1h", "4h", "1d"];

export function TimeframeSelector({
  value,
  onChange,
  timeframes = LIVE_TIMEFRAMES,
}: {
  value: Timeframe;
  onChange: (timeframe: Timeframe) => void;
  /** Defaults to the live-only set (matches the main dashboard's chart, which can only
   * ever show real data for these) -- pass ON_DEMAND_TIMEFRAMES for a caller that
   * triggers a fresh on-demand analysis per selection instead, like "Check a pair". */
  timeframes?: Timeframe[];
}) {
  return (
    <div className="flex items-center gap-0.5 rounded-lg bg-zinc-800 p-0.5">
      {timeframes.map((timeframe) => (
        <button
          key={timeframe}
          type="button"
          onClick={() => onChange(timeframe)}
          className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
            value === timeframe ? "bg-sky-500/15 text-sky-400" : "text-zinc-500 hover:text-zinc-300"
          }`}
        >
          {timeframe}
        </button>
      ))}
    </div>
  );
}
