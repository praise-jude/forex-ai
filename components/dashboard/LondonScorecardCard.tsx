"use client";

import { usePolledResource } from "@/lib/hooks/usePolledResource";
import type { LondonScorecard, ScorecardStats } from "@/lib/market/londonScorecard";

type Response = LondonScorecard & { test: { winRatePct: number; averageR: number; profitFactor: number }; minTrades: number };

const POLL_MS = 5 * 60_000;
const fetchScorecard = async (): Promise<Response> => (await fetch("/api/london-scorecard", { cache: "no-store" })).json();

const VERDICT_STYLE: Record<LondonScorecard["verdict"], string> = {
  too_early: "text-zinc-300",
  on_track: "text-emerald-400",
  below_test: "text-amber-300",
  well_below_test: "text-rose-400",
};

function Row({ label, stats }: { label: string; stats: ScorecardStats }) {
  return (
    <p className="text-sm text-zinc-300">
      <span className="font-semibold text-zinc-100">{label}:</span> {stats.trades} trade{stats.trades === 1 ? "" : "s"} · {stats.wins} win
      {stats.wins === 1 ? "" : "s"} ·{" "}
      <span className={stats.netUsd >= 0 ? "text-emerald-400" : "text-rose-400"}>
        {stats.netUsd >= 0 ? "+" : ""}${stats.netUsd.toFixed(2)}
      </span>
      {stats.profitFactor !== null && ` · profit factor ${stats.profitFactor}`}
    </p>
  );
}

/** The London breakout's live results against its honest backtest (lib/market/londonScorecard.ts). */
export function LondonScorecardCard() {
  const { data } = usePolledResource("london-scorecard", fetchScorecard, POLL_MS);
  if (!data) return null;
  return (
    <section className="rounded-xl border border-white/10 bg-zinc-900 p-3.5">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-300">📊 London breakout scorecard</h2>
      <div className="mt-2 flex flex-col gap-1">
        <Row label="This week" stats={data.week} />
        <Row label="Since start" stats={data.sinceStart} />
        <p className="text-xs text-zinc-500">
          The honest test expects about {data.test.winRatePct}% wins and a profit factor of {data.test.profitFactor}. Judged after {data.minTrades} trades.
        </p>
        <p className={`mt-1 text-sm font-semibold ${VERDICT_STYLE[data.verdict]}`}>{data.advice}</p>
      </div>
    </section>
  );
}
