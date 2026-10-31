"use client";

import { useEffect, useState } from "react";

interface RiskSetting {
  riskPerTradePct: number;
  source: "dashboard" | "railway";
  min: number;
  max: number;
  step: number;
}

/**
 * "Risk per trade" − / + control (lib/market/riskSetting.ts): sets the % of balance the
 * autopilot risks per trade, live, without touching Railway or restarting the app. Each
 * press saves immediately and applies to the very next trade.
 */
export function RiskSettingControl() {
  const [data, setData] = useState<RiskSetting | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/risk-setting", { cache: "no-store" })
      .then((res) => res.json())
      .then((body: RiskSetting) => setData(body))
      .catch(() => setError("Couldn't load"));
  }, []);

  async function change(delta: number) {
    if (!data) return;
    const next = Math.min(data.max, Math.max(data.min, Number((data.riskPerTradePct + delta).toFixed(2))));
    if (next === data.riskPerTradePct) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/risk-setting", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ riskPerTradePct: next }),
      });
      if (!res.ok) throw new Error();
      setData((await res.json()) as RiskSetting);
    } catch {
      setError("Couldn't save");
    } finally {
      setBusy(false);
    }
  }

  const pct = data?.riskPerTradePct;
  const tone = pct === undefined ? "text-zinc-300" : pct > 2 ? "text-rose-400" : pct > 1 ? "text-amber-300" : "text-emerald-300";
  const button = "h-6 w-6 rounded border border-white/10 bg-zinc-900 text-sm font-bold text-zinc-200 hover:bg-zinc-700 disabled:opacity-40";

  return (
    <div
      className="flex items-center gap-2 rounded-lg border border-white/10 bg-zinc-800/60 px-2.5 py-1.5"
      title="How much of your balance the autopilot risks on each trade (hitting the stop loss). Applies to the next trade -- no restart."
    >
      <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Risk per trade</span>
      <button type="button" className={button} disabled={!data || busy || pct === data?.min} onClick={() => void change(-(data?.step ?? 0.25))}>
        −
      </button>
      <span className={`w-12 text-center text-sm font-semibold tabular-nums ${tone}`}>{pct === undefined ? "…" : `${pct}%`}</span>
      <button type="button" className={button} disabled={!data || busy || pct === data?.max} onClick={() => void change(data?.step ?? 0.25)}>
        +
      </button>
      {error && <span className="text-[11px] text-rose-400">{error}</span>}
    </div>
  );
}
