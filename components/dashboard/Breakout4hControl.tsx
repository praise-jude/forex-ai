"use client";

import { useEffect, useState } from "react";

interface Breakout4h {
  enabled: boolean;
}

/**
 * "4h breakout" on/off (lib/market/breakout4hSetting.ts): whether the autopilot trades the 4-hour
 * breakout, on live and demo. Each press saves immediately.
 */
export function Breakout4hControl() {
  const [data, setData] = useState<Breakout4h | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/breakout-4h", { cache: "no-store" })
      .then((res) => res.json())
      .then((body: Breakout4h) => setData(body))
      .catch(() => setError("Couldn't load"));
  }, []);

  async function toggle() {
    if (!data) return;
    const ok = window.confirm(
      data.enabled
        ? "Turn the 4h breakout OFF?\n\nNo new 4-hour trades on live or demo. Trades already open stay open."
        : "Turn the 4h breakout ON?\n\nThe autopilot will trade it on live and demo. It holds trades for hours or days, including over weekends, and has had long losing runs in tests."
    );
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/breakout-4h", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: !data.enabled }),
      });
      if (!res.ok) throw new Error();
      setData((await res.json()) as Breakout4h);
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
      title="ON: the autopilot trades the 4-hour breakout on live and demo (2x target). OFF: no new 4-hour trades. Open trades are not touched."
    >
      <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">4h breakout</span>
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
