"use client";

import { useEffect, useState } from "react";

type Protection = "one_per_pair" | "weekly_limit" | "failed_breakout_cooldown";
interface Snapshot {
  protections: Record<Protection, { demo: boolean; live: boolean }>;
}

const LABEL: Record<Protection, string> = { one_per_pair: "One trade per pair", weekly_limit: "Weekly loss limit", failed_breakout_cooldown: "Failed-trade cooldown" };
const HELP: Record<Protection, string> = {
  one_per_pair: "No new autopilot trade on a pair while another autopilot trade on that pair is still open. Stops London, 4H and SMC stacking on the same pair.",
  weekly_limit: "No new trades for the rest of the week once the week's loss reaches 5% of the equity the week started with. Trading starts again on Monday.",
  failed_breakout_cooldown: "After a trade on a pair is stopped out, no new trade on that same pair for 4 hours. Stops the engines re-entering the same failed move.",
};

/** A safety switch (lib/market/protectionSetting.ts) with a Demo and a Live side. Both OFF until pressed; each press saves at once. */
export function ProtectionControl({ protection }: { protection: Protection }) {
  const [data, setData] = useState<{ demo: boolean; live: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = LABEL[protection];

  useEffect(() => {
    fetch("/api/protections", { cache: "no-store" })
      .then((res) => res.json())
      .then((body: Snapshot) => setData(body.protections[protection]))
      .catch(() => setError("Couldn't load"));
  }, [protection]);

  async function toggle(account: "demo" | "live") {
    if (!data) return;
    const turningOn = !data[account];
    const ok = window.confirm(
      turningOn
        ? `Turn "${label}" ON for ${account}?\n\n${HELP[protection]}\n\nIt only blocks new trades. Trades already open stay open.`
        : `Turn "${label}" OFF for ${account}?\n\nThe ${account} account will no longer have this protection.`
    );
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/protections", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ protection, account, enabled: turningOn }),
      });
      if (!res.ok) throw new Error();
      setData(((await res.json()) as Snapshot).protections[protection]);
    } catch {
      setError("Couldn't save");
    } finally {
      setBusy(false);
    }
  }

  const button = (account: "demo" | "live") => (
    <button
      type="button"
      disabled={!data || busy}
      onClick={() => void toggle(account)}
      className={`rounded px-2 py-0.5 text-xs font-bold disabled:opacity-40 ${data?.[account] ? "bg-emerald-500/20 text-emerald-300" : "bg-zinc-900 text-zinc-400"} border border-white/10 hover:bg-zinc-700`}
    >
      {account === "demo" ? "Demo" : "Live"} {data === null ? "…" : data[account] ? "ON" : "OFF"}
    </button>
  );

  return (
    <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-zinc-800/60 px-2.5 py-1.5" title={HELP[protection]}>
      <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">{label}</span>
      {button("demo")}
      {button("live")}
      {error && <span className="text-[11px] text-rose-400">{error}</span>}
    </div>
  );
}
