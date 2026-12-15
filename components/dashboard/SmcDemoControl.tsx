"use client";

import { useEffect, useState } from "react";

interface SmcDemo {
  enabled: boolean;
  demoOnly: boolean;
}

/**
 * "SMC (demo only)" on/off (lib/market/smcDemoSetting.ts): runs the SMC engine and trades it on the demo account only,
 * never live. Each press saves immediately.
 */
export function SmcDemoControl() {
  const [data, setData] = useState<SmcDemo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/smc-demo", { cache: "no-store" })
      .then((res) => res.json())
      .then((body: SmcDemo) => setData(body))
      .catch(() => setError("Couldn't load"));
  }, []);

  async function toggle() {
    if (!data) return;
    const ok = window.confirm(
      data.enabled
        ? "Turn SMC OFF?\n\nNo new SMC trades on demo. Trades already open stay open."
        : "Turn SMC ON (demo only)?\n\nSMC will place trades on your DEMO account only, never live. It has no backtest behind it, so judge it by the SMC scorecard after about 20 trades."
    );
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/smc-demo", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: !data.enabled }),
      });
      if (!res.ok) throw new Error();
      setData((await res.json()) as SmcDemo);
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
      title="ON: SMC trades on the demo account only, never live. OFF: SMC does not run. Open trades are not touched."
    >
      <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">SMC (demo only)</span>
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
