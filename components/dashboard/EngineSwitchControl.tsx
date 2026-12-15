"use client";

import { useEffect, useState } from "react";

type Engine = "smc" | "mean_reversion" | "trend_continuation";
interface EngineState {
  demo: boolean;
  live: boolean;
  running: boolean;
  demoOnly: boolean;
}

const LABEL: Record<Engine, string> = { smc: "SMC", mean_reversion: "Range", trend_continuation: "Trend" };

/**
 * Test switches for one engine (lib/market/engineSwitchSetting.ts): "demo" lets it trade the demo account only, "live" lets it trade
 * live as well, so each engine can be judged on both accounts and the best one chosen. Both OFF until pressed; each press saves at once.
 */
export function EngineSwitchControl({ engine }: { engine: Engine }) {
  const [data, setData] = useState<EngineState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = LABEL[engine];

  useEffect(() => {
    fetch("/api/engine-switch", { cache: "no-store" })
      .then((res) => res.json())
      .then((body: { engines: Record<Engine, EngineState> }) => setData(body.engines[engine]))
      .catch(() => setError("Couldn't load"));
  }, [engine]);

  async function toggle(scope: "demo" | "live") {
    if (!data) return;
    const turningOn = !data[scope];
    const ok = window.confirm(
      turningOn
        ? scope === "demo"
          ? `Turn ${label} ON for demo?\n\n${label} will place trades on your DEMO account only (live only if you also turn on ${label} live). It has no backtest behind it, so judge it by its scorecard after about 20 trades.`
          : `Turn ${label} ON for live?\n\n${label} will place REAL trades on your live account as well as demo, under the same safety limits. It has no backtest behind it. Use this to compare live and demo results on its scorecard.`
        : `Turn ${label} ${scope} OFF?\n\nNo new ${label} trades on ${scope === "demo" ? "demo (unless live is on)" : "live"}. Trades already open stay open.`
    );
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/engine-switch", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ engine, scope, enabled: turningOn }),
      });
      if (!res.ok) throw new Error();
      setData(((await res.json()) as { engines: Record<Engine, EngineState> }).engines[engine]);
    } catch {
      setError("Couldn't save");
    } finally {
      setBusy(false);
    }
  }

  const button = (scope: "demo" | "live") => (
    <button
      type="button"
      disabled={!data || busy}
      onClick={() => void toggle(scope)}
      className={`rounded px-2 py-0.5 text-xs font-bold disabled:opacity-40 ${data?.[scope] ? "bg-emerald-500/20 text-emerald-300" : "bg-zinc-900 text-zinc-400"} border border-white/10 hover:bg-zinc-700`}
    >
      {scope === "demo" ? "Demo" : "Live"} {data === null ? "…" : data[scope] ? "ON" : "OFF"}
    </button>
  );

  return (
    <div
      className="flex items-center gap-2 rounded-lg border border-white/10 bg-zinc-800/60 px-2.5 py-1.5"
      title={`${label} test switches. Demo ON: ${label} trades the demo account only. Live ON: ${label} also trades live, so you can compare. Both OFF: ${label} does not run (unless your server list already names it).`}
    >
      <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">{label}</span>
      {button("demo")}
      {button("live")}
      {error && <span className="text-[11px] text-rose-400">{error}</span>}
    </div>
  );
}
