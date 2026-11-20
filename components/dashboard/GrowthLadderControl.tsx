"use client";

import { useEffect, useState } from "react";

interface GrowthLadder {
  enabled: boolean;
  source: "dashboard" | "railway";
  baseRiskPct: number;
  maxRiskPct: number;
  level: 0 | 1 | 2;
  riskPct: number;
  wouldRiskPct: number;
  trades: number;
  tradesNeeded: number;
  drawdownR: number;
  reason: string;
}

/**
 * "Growth ladder" on/off (lib/market/growthLadder.ts): lets the London breakout's risk per trade
 * climb a rung at a time while the live trades keep proving the edge, and fall straight back to the
 * base after a 4R drawdown. OFF until you press it. Each press saves immediately and applies from
 * the next trade.
 */
export function GrowthLadderControl() {
  const [data, setData] = useState<GrowthLadder | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/growth-ladder", { cache: "no-store" })
      .then((res) => res.json())
      .then((body: GrowthLadder) => setData(body))
      .catch(() => setError("Couldn't load"));
  }, []);

  async function toggle() {
    if (!data) return;
    if (!data.enabled) {
      const ok = window.confirm(
        `Turn the growth ladder ON?\n\nRight now it would risk ${data.wouldRiskPct}% per London trade (your base is ${data.baseRiskPct}%, the most it can ever use is ${data.maxRiskPct}%).\n\n${data.reason}\n\nIt only raises risk while your live London trades keep clearing the bar, and drops back to ${data.baseRiskPct}% after a 4R drawdown. You can turn it off any time.`
      );
      if (!ok) return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/growth-ladder", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: !data.enabled }),
      });
      if (!res.ok) throw new Error();
      setData((await res.json()) as GrowthLadder);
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
      title={data ? `${data.reason} (${data.trades} live London trades so far; base ${data.baseRiskPct}%, cap ${data.maxRiskPct}%.) ON: risk per London trade climbs a rung at a time while the live trades prove the edge, and drops back after a 4R drawdown. OFF: always the base risk.` : "Growth ladder"}
    >
      <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Growth ladder</span>
      <button
        type="button"
        disabled={!data || busy}
        onClick={() => void toggle()}
        className={`rounded px-2 py-0.5 text-xs font-bold disabled:opacity-40 ${on ? "bg-emerald-500/20 text-emerald-300" : "bg-zinc-900 text-zinc-400"} border border-white/10 hover:bg-zinc-700`}
      >
        {on === undefined ? "…" : on ? `ON · ${data?.riskPct}%` : "OFF"}
      </button>
      {data && !on && <span className="text-[11px] text-zinc-500">would be {data.wouldRiskPct}%</span>}
      {error && <span className="text-[11px] text-rose-400">{error}</span>}
    </div>
  );
}
