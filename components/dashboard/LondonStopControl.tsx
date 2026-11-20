"use client";

import { useEffect, useState } from "react";

interface LondonStop {
  enabled: boolean;
  multiple: number;
  source: "dashboard" | "railway";
}

/**
 * "Wider stop" on/off (lib/market/londonStop.ts): puts every London breakout's stop 1.5x as far from
 * the entry, with the target moved out to match (still 1.5x the stop). OFF until you press it. Each
 * press saves immediately and applies from the next 15-minute bar; trades already open keep the stop
 * they were placed with.
 */
export function LondonStopControl() {
  const [data, setData] = useState<LondonStop | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/london-stop", { cache: "no-store" })
      .then((res) => res.json())
      .then((body: LondonStop) => setData(body))
      .catch(() => setError("Couldn't load"));
  }, []);

  async function toggle() {
    if (!data) return;
    if (!data.enabled) {
      const ok = window.confirm(
        `Turn the wider London stop ON?\n\nEvery London breakout from the next 15-minute bar will use a stop ${data.multiple}x as far from the entry as today's, and a target ${data.multiple}x further out. A stopped trade still costs 1R, but the lot is smaller, and a few more breakouts may be skipped on a small balance.\n\nIn the backtest this beat the current stop in both the 90 and 180-day windows, but only modestly. Trades already open keep their stop. You can turn it off any time.`
      );
      if (!ok) return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/london-stop", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: !data.enabled }),
      });
      if (!res.ok) throw new Error();
      setData((await res.json()) as LondonStop);
    } catch {
      setError("Couldn't save");
    } finally {
      setBusy(false);
    }
  }

  const on = data?.enabled;
  return (
    <div
      className="flex items-center gap-2 rounded-lg border border-white/10 bg-zinc-800/60 px-2.5 py-1.5"
      title={`ON: London breakouts use a stop ${data?.multiple ?? 1.5}x as far from the entry, and a target ${data?.multiple ?? 1.5}x further out (reward:risk stays 1.5). OFF: the stop at the far side of the Asian range. Applies from the next 15-minute bar; open trades keep their stop.`}
    >
      <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Wider stop</span>
      <button
        type="button"
        disabled={!data || busy}
        onClick={() => void toggle()}
        className={`rounded px-2 py-0.5 text-xs font-bold disabled:opacity-40 ${on ? "bg-emerald-500/20 text-emerald-300" : "bg-zinc-900 text-zinc-400"} border border-white/10 hover:bg-zinc-700`}
      >
        {on === undefined ? "…" : on ? `ON · ${data?.multiple}x` : "OFF"}
      </button>
      {error && <span className="text-[11px] text-rose-400">{error}</span>}
    </div>
  );
}
