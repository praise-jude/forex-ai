"use client";

import { useState } from "react";
import { usePolledResource } from "@/lib/hooks/usePolledResource";
import type { LondonScorecard, ScorecardStats } from "@/lib/market/londonScorecard";

type Response = LondonScorecard & { engineOn?: boolean; test: { winRatePct: number; averageR: number; profitFactor: number }; minTrades: number };

const POLL_MS = 5 * 60_000;
const fetchScorecard = async (path: string, account: "live" | "demo"): Promise<Response> =>
  (await fetch(`${path}${path.includes("?") ? "&" : "?"}account=${account}`, { cache: "no-store" })).json();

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
  return <ScorecardCard path="/api/london-scorecard" title="📊 London breakout scorecard" />;
}

/** The same card for the 4h breakout. */
export function Breakout4hScorecardCard() {
  return <ScorecardCard path="/api/breakout-4h-scorecard" title="📊 4H breakout scorecard" />;
}

/** The same card for SMC, Range or Trend. It hides until the engine is on or has traded. */
export function EngineScorecardCard({ engine, name }: { engine: "smc" | "mean_reversion" | "trend_continuation"; name: string }) {
  return <ScorecardCard path={`/api/engine-scorecard?engine=${engine}`} title={`📊 ${name} scorecard`} hideWhenOff />;
}

function ScorecardCard({ path, title, hideWhenOff = false }: { path: string; title: string; hideWhenOff?: boolean }) {
  const [account, setAccount] = useState<"live" | "demo">("live");
  return <ScorecardView key={account} path={path} title={title} account={account} onAccount={setAccount} hideWhenOff={hideWhenOff} />;
}

function ScorecardView({ path, title, account, onAccount, hideWhenOff = false }: { path: string; title: string; account: "live" | "demo"; onAccount: (a: "live" | "demo") => void; hideWhenOff?: boolean }) {
  const { data } = usePolledResource(`${path}:${account}`, () => fetchScorecard(path, account), POLL_MS);
  // Before the first response the card still shows its switch, so the viewer can always go back.
  if (!data && account === "live") return null;
  // An engine that is off and has never traded keeps its card out of the way.
  if (hideWhenOff && data && data.engineOn === false && data.sinceStart.trades === 0 && account === "live") return null;
  return (
    <section className="rounded-xl border border-white/10 bg-zinc-900 p-3.5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-300">{title}</h2>
        <div className="inline-flex rounded-md border border-white/10 p-0.5 text-[11px]">
          {(["live", "demo"] as const).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => onAccount(key)}
              aria-pressed={account === key}
              className={`rounded px-2 py-0.5 font-semibold capitalize ${account === key ? "bg-zinc-700 text-zinc-100" : "text-zinc-400 hover:text-zinc-200"}`}
            >
              {key}
            </button>
          ))}
        </div>
      </div>
      {!data ? (
        <p className="mt-2 text-sm text-zinc-500">Loading…</p>
      ) : (
      <div className="mt-2 flex flex-col gap-1">
        <Row label="This week" stats={data.week} />
        <Row label="Since start" stats={data.sinceStart} />
        <p className="text-xs text-zinc-500">
          The honest test expects about {data.test.winRatePct}% wins and a profit factor of {data.test.profitFactor}. Judged after {data.minTrades} trades.
        </p>
        <p className={`mt-1 text-sm font-semibold ${VERDICT_STYLE[data.verdict]}`}>{data.advice}</p>
      </div>
      )}
    </section>
  );
}
