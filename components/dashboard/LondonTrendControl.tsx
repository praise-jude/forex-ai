"use client";

import { useEffect, useState } from "react";

interface LondonTrend {
  enabled: boolean;
}

/**
 * "Trend filter" on/off (lib/market/londonTrend.ts): London breakouts only trade with the daily trend.
 * Covers live and demo. Each press saves immediately and applies from the next 15-minute bar.
 */
export function LondonTrendControl() {
  const [data, setData] = useState<LondonTrend | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/london-trend", { cache: "no-store" })
      .then((res) => res.json())
      .then((body: LondonTrend) => setData(body))
      .catch(() => setError("Couldn't load"));
  }, []);

  async function toggle() {
    if (!data) return;
    const ok = window.confirm(
      data.enabled
        ? "Turn the daily trend filter OFF?\n\nLondon breakouts will trade in both directions again, on live and demo, from the next 15-minute bar."
        : "Turn the daily trend filter ON?\n\nLondon will only buy when the daily trend is up and only sell when it is down, on live and demo. About half as many trades. In tests it did better over 90 days but earned less over 180 days."
    );
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/london-trend", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: !data.enabled }),
      });
      if (!res.ok) throw new Error();
      setData((await res.json()) as LondonTrend);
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
      title="ON: London breakouts only trade with the daily trend (live and demo). OFF: both directions. Applies from the next 15-minute bar; open trades are not touched."
    >
      <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Trend filter</span>
      <button
        type="button"
        disabled={!data || busy}
        onClick={() => void toggle()}
        className={`rounded px-2 py-0.5 text-xs font-bold disabled:opacity-40 ${on ? "bg-emerald-500/20 text-emerald-300" : "bg-zinc-900 text-zinc-400"} border border-white/10 hover:bg-zinc-700`}
      >
        {on === undefined ? "…" : on ? "ON" : "OFF"}
      </button>
      {error && <span className="text-[11px] text-rose-400">{error}</span>}
    </div>
  );
}
