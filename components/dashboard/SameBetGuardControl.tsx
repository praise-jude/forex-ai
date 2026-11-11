"use client";

import { useEffect, useState } from "react";

interface SameBetGuard {
  enabled: boolean;
  source: "dashboard" | "railway";
}

/**
 * "Same-bet guard" on/off (lib/market/sameBetSetting.ts): whether the autopilot skips a London
 * trade that repeats the bet of one already open (e.g. EUR/USD short beside GBP/USD short --
 * both "dollar up"). Each press saves immediately and applies to the very next trade.
 */
export function SameBetGuardControl() {
  const [data, setData] = useState<SameBetGuard | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/same-bet-guard", { cache: "no-store" })
      .then((res) => res.json())
      .then((body: SameBetGuard) => setData(body))
      .catch(() => setError("Couldn't load"));
  }, []);

  async function toggle() {
    if (!data) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/same-bet-guard", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: !data.enabled }),
      });
      if (!res.ok) throw new Error();
      setData((await res.json()) as SameBetGuard);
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
      title="ON: skips a London trade that repeats the bet of one already open (for example EUR/USD short beside GBP/USD short -- both 'dollar up'). Fewer trades, smaller losing days. OFF: every London signal fires. Applies to the next trade -- no restart."
    >
      <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Same-bet guard</span>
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
