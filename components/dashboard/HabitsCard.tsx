"use client";

import { usePolledResource } from "@/lib/hooks/usePolledResource";
import { HABIT_MIN_TRADES, type TradingHabits } from "@/lib/market/tradingHabits";

export const HABITS_POLL_MS = 60_000;
export const fetchHabits = async (): Promise<TradingHabits> => (await fetch("/api/habits", { cache: "no-store" })).json();

const money = (value: number | null) => (value === null ? "—" : `$${value.toFixed(2)}`);

/** My habits (lib/market/tradingHabits.ts): manual trades today, and wins against losses. */
export function HabitsCard() {
  const { data } = usePolledResource<TradingHabits>("habits", fetchHabits, HABITS_POLL_MS);
  if (!data) return null;
  const { manualToday, manualPerDay, warning, results } = data;

  return (
    <section className="rounded-xl border border-violet-500/30 bg-violet-500/5 p-3.5">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-violet-300">🧭 My habits</h2>
      <p className="mt-2 text-sm text-zinc-300">
        Manual trades today: <span className="font-semibold text-zinc-100">{manualToday}</span> of {manualPerDay}
      </p>
      {warning && <p className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-sm font-semibold text-amber-300">{warning}</p>}

      {results ? (
        <>
          <p className="mt-2 text-sm text-zinc-300">
            Last {results.trades} manual trades: average win <span className="font-semibold text-emerald-400">{money(results.averageWin)}</span>, average loss{" "}
            <span className="font-semibold text-rose-400">{money(results.averageLoss)}</span>
          </p>
          {results.winsToCoverLoss !== null && results.winRateNeededPct !== null && (
            <p className="mt-1 text-sm text-zinc-300">
              One loss takes back {results.winsToCoverLoss.toFixed(1)} wins. You win {results.winRatePct}% and need about {results.winRateNeededPct}% to break even.
            </p>
          )}
          <p className="mt-1 text-sm text-zinc-300">Reached take profit: {results.takeProfitHits} of {results.trades}</p>
          <p className="mt-2 text-sm font-semibold text-zinc-100">{results.advice}</p>
        </>
      ) : (
        <p className="mt-2 text-xs text-zinc-500">Your results appear here after {HABIT_MIN_TRADES} closed manual trades.</p>
      )}
      <p className="mt-2 text-[11px] text-zinc-500">This only informs you. It never blocks or changes a trade.</p>
    </section>
  );
}
