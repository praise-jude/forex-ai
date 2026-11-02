"use client";

import { usePolledResource } from "@/lib/hooks/usePolledResource";
import {
  BEGINNER_TOOL_KEYS,
  BEGINNER_TOOL_LABEL,
  HABIT_MIN_TRADES,
  MANUAL_PER_DAY_MAX,
  MANUAL_PER_DAY_MIN,
  type BeginnerTool,
  type HabitsSnapshot,
} from "@/lib/market/tradingHabits";
import { TradingWordsCard } from "./TradingWords";

export const HABITS_POLL_MS = 60_000;
export const fetchHabits = async (): Promise<HabitsSnapshot> => (await fetch("/api/habits", { cache: "no-store" })).json();

const money = (value: number | null) => (value === null ? "—" : `$${value.toFixed(2)}`);

/** The on/off switches, always shown so a tool that's off can be turned back on, then
 * whichever cards are on. */
export function BeginnerToolsPanel() {
  const { data, setData } = usePolledResource<HabitsSnapshot>("habits", fetchHabits, HABITS_POLL_MS);
  if (!data) return null;

  async function save(change: { tool: BeginnerTool; enabled: boolean } | { manualPerDay: number }) {
    const res = await fetch("/api/habits", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(change),
    });
    if (res.ok) setData((await res.json()) as HabitsSnapshot);
  }

  return (
    <>
      <section className="rounded-xl border border-white/10 bg-zinc-900 p-3.5">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-300">🧰 Beginner tools</h2>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {BEGINNER_TOOL_KEYS.map((tool) => (
            <button
              key={tool}
              type="button"
              aria-pressed={data.tools[tool]}
              onClick={() => void save({ tool, enabled: !data.tools[tool] })}
              className={`rounded border px-2 py-1 text-[11px] font-semibold ${
                data.tools[tool] ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300" : "border-white/10 bg-zinc-800 text-zinc-400"
              }`}
            >
              {BEGINNER_TOOL_LABEL[tool]}: {data.tools[tool] ? "ON" : "OFF"}
            </button>
          ))}
        </div>
      </section>
      {data.tools.habits && <HabitsCard habits={data} onSetPerDay={(manualPerDay) => void save({ manualPerDay })} />}
      {data.tools.words && <TradingWordsCard />}
    </>
  );
}

/** My habits (lib/market/tradingHabits.ts): manual trades today, and wins against losses. */
function HabitsCard({ habits, onSetPerDay }: { habits: HabitsSnapshot; onSetPerDay: (perDay: number) => void }) {
  const { manualToday, manualPerDay, warning, results } = habits;
  const stepButton = "h-7 w-7 rounded border border-white/15 bg-zinc-800 text-sm font-bold text-zinc-100 disabled:opacity-40";

  return (
    <section className="rounded-xl border border-violet-500/30 bg-violet-500/5 p-3.5">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-violet-300">🧭 My habits</h2>
      <p className="mt-2 text-sm text-zinc-300">
        Manual trades today: <span className="font-semibold text-zinc-100">{manualToday}</span> of {manualPerDay}
      </p>
      <div className="mt-1.5 flex items-center gap-2 text-sm text-zinc-300">
        <span>My plan: trades per day</span>
        <button type="button" aria-label="Fewer trades per day" disabled={manualPerDay <= MANUAL_PER_DAY_MIN} onClick={() => onSetPerDay(manualPerDay - 1)} className={stepButton}>
          −
        </button>
        <span className="w-6 text-center font-semibold text-zinc-100">{manualPerDay}</span>
        <button type="button" aria-label="More trades per day" disabled={manualPerDay >= MANUAL_PER_DAY_MAX} onClick={() => onSetPerDay(manualPerDay + 1)} className={stepButton}>
          +
        </button>
      </div>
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
