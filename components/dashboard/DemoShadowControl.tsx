"use client";

import { useEffect, useState } from "react";

interface DemoShadow {
  enabled: boolean;
  configured: boolean;
  source: "dashboard" | "railway";
}

/**
 * "Demo shadow" on/off (lib/market/demoShadowSetting.ts): while ON, every London / Tokyo breakout the
 * live autopilot takes is also placed on your MetaApi demo account, so you can watch the engine work
 * with no money at risk. It never changes the live trade, and demo trades stay out of the live journal
 * scores. OFF until you press it. Needs the demo account set up first.
 */
export function DemoShadowControl() {
  const [data, setData] = useState<DemoShadow | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/demo-shadow", { cache: "no-store" })
      .then((res) => res.json())
      .then((body: DemoShadow) => setData(body))
      .catch(() => setError("Couldn't load"));
  }, []);

  async function toggle() {
    if (!data) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/demo-shadow", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: !data.enabled }),
      });
      if (!res.ok) throw new Error();
      setData((await res.json()) as DemoShadow);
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
      title="ON: every London / Tokyo breakout the live autopilot takes is also placed on your demo account (no real money). It never changes the live trade. OFF: nothing is sent to demo. Applies from the next breakout."
    >
      <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Demo shadow</span>
      <button
        type="button"
        disabled={!data || busy}
        onClick={() => void toggle()}
        className={`rounded px-2 py-0.5 text-xs font-bold disabled:opacity-40 ${on ? "bg-emerald-500/20 text-emerald-300" : "bg-zinc-900 text-zinc-400"} border border-white/10 hover:bg-zinc-700`}
      >
        {on === undefined ? "…" : on ? "ON" : "OFF"}
      </button>
      {data && !data.configured && <span className="text-[11px] text-amber-400">demo account not set up</span>}
      {error && <span className="text-[11px] text-rose-400">{error}</span>}
    </div>
  );
}
