"use client";

import { useEffect, useState } from "react";

interface ProfitGuard {
  alertUsd: number;
  autoCloseUsd: number;
  step: number;
  max: number;
}

/**
 * Profit alert / auto-close settings (lib/market/profitGuard.ts): ring the phone when a
 * trade is up $X, and optionally close it automatically at +$Y. $0 = off for either.
 */
export function ProfitGuardControl() {
  const [data, setData] = useState<ProfitGuard | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/profit-guard", { cache: "no-store" })
      .then((res) => res.json())
      .then((body: ProfitGuard) => setData(body))
      .catch(() => setError("Couldn't load"));
  }, []);

  async function change(key: "alertUsd" | "autoCloseUsd", delta: number) {
    if (!data) return;
    const next = Math.min(data.max, Math.max(0, data[key] + delta));
    if (key === "autoCloseUsd" && next > 0 && data.autoCloseUsd === 0) {
      const ok = window.confirm(
        `Turn on auto-close at +$${next.toFixed(2)}? Every trade (autopilot and manual) will be closed as soon as it's up that much -- small wins are banked, but bigger winners are cut short while losers still run to their stop.`
      );
      if (!ok) return;
    }
    setError(null);
    try {
      const res = await fetch("/api/profit-guard", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ [key]: next }),
      });
      if (!res.ok) throw new Error();
      setData((await res.json()) as ProfitGuard);
    } catch {
      setError("Couldn't save");
    }
  }

  const button = "h-6 w-6 rounded border border-white/10 bg-zinc-900 text-sm font-bold text-zinc-200 hover:bg-zinc-700 disabled:opacity-40";
  const label = (v: number | undefined) => (v === undefined ? "…" : v === 0 ? "Off" : `+$${v.toFixed(2)}`);

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-white/10 bg-zinc-800/60 px-2.5 py-1.5">
      <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500" title="Ring the phone once when an open trade's profit reaches this">
        Profit alert
      </span>
      <button type="button" className={button} disabled={!data || data.alertUsd === 0} onClick={() => void change("alertUsd", -(data?.step ?? 0.5))}>
        −
      </button>
      <span className="w-14 text-center text-sm font-semibold tabular-nums text-emerald-300">{label(data?.alertUsd)}</span>
      <button type="button" className={button} disabled={!data} onClick={() => void change("alertUsd", data?.step ?? 0.5)}>
        +
      </button>
      <span className="ml-1 text-[11px] font-semibold uppercase tracking-wide text-zinc-500" title="Close every trade automatically once it's up this much (Off by default)">
        Auto-close
      </span>
      <button type="button" className={button} disabled={!data || data.autoCloseUsd === 0} onClick={() => void change("autoCloseUsd", -(data?.step ?? 0.5))}>
        −
      </button>
      <span className={`w-14 text-center text-sm font-semibold tabular-nums ${data?.autoCloseUsd ? "text-amber-300" : "text-zinc-400"}`}>{label(data?.autoCloseUsd)}</span>
      <button type="button" className={button} disabled={!data} onClick={() => void change("autoCloseUsd", data?.step ?? 0.5)}>
        +
      </button>
      {error && <span className="text-[11px] text-rose-400">{error}</span>}
    </div>
  );
}
