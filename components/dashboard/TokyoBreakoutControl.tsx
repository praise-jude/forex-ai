"use client";

import { useEffect, useState } from "react";

interface TokyoBreakout {
  enabled: boolean;
  riskPerTradePct: number;
  source: "dashboard" | "railway";
}

/**
 * "Tokyo breakout" on/off (lib/market/tokyoSetting.ts): whether the autopilot also trades the
 * Tokyo breakout at night, 1am-5am Nigeria time, at its own small risk. Each press saves
 * immediately and applies from the next 15-minute bar.
 */
export function TokyoBreakoutControl() {
  const [data, setData] = useState<TokyoBreakout | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/tokyo-breakout", { cache: "no-store" })
      .then((res) => res.json())
      .then((body: TokyoBreakout) => setData(body))
      .catch(() => setError("Couldn't load"));
  }, []);

  async function toggle() {
    if (!data) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/tokyo-breakout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: !data.enabled }),
      });
      if (!res.ok) throw new Error();
      setData((await res.json()) as TokyoBreakout);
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
      title={`ON: the autopilot also trades the Tokyo breakout at night, 1am-5am Nigeria time (00:00-04:00 UTC) on weekdays, at ${data?.riskPerTradePct ?? 0.25}% risk per trade. OFF: London breakout only. Applies from the next 15-minute bar -- no restart.`}
    >
      <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Tokyo (night)</span>
      <button
        type="button"
        disabled={!data || busy}
        onClick={() => void toggle()}
        className={`rounded px-2 py-0.5 text-xs font-bold disabled:opacity-40 ${on ? "bg-emerald-500/20 text-emerald-300" : "bg-zinc-900 text-zinc-400"} border border-white/10 hover:bg-zinc-700`}
      >
        {on === undefined ? "…" : on ? `ON · ${data?.riskPerTradePct}%` : "OFF"}
      </button>
      {error && <span className="text-[11px] text-rose-400">{error}</span>}
    </div>
  );
}
