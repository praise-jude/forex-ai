"use client";

import { useState } from "react";
import { usePolledResource } from "@/lib/hooks/usePolledResource";
import type { EngineHealth, HealthStatus } from "@/lib/market/strategyHealth";

type Response = { window: number; engines: EngineHealth[] };
const STYLE: Record<HealthStatus, string> = { too_early: "text-zinc-400", healthy: "text-emerald-400", weak: "text-amber-300", warning: "text-rose-400" };
const WORD: Record<HealthStatus, string> = { too_early: "Too early", healthy: "Healthy", weak: "Weak", warning: "Warning" };

/** How each engine is doing over its last trades (lib/market/strategyHealth.ts). Warns only -- it never switches anything off. */
export function StrategyHealthCard() {
  const [account, setAccount] = useState<"live" | "demo">("demo");
  const { data } = usePolledResource<Response>(`health-${account}`, async () => (await fetch(`/api/strategy-health?account=${account}`, { cache: "no-store" })).json(), 5 * 60_000);
  return (
    <section className="rounded-xl border border-white/10 bg-zinc-900/60 p-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-zinc-100">🩺 Strategy health (last {data?.window ?? 20} trades)</h3>
        <div className="flex gap-1">
          {(["demo", "live"] as const).map((a) => (
            <button key={a} type="button" onClick={() => setAccount(a)} className={`rounded px-2 py-0.5 text-xs font-bold border border-white/10 ${account === a ? "bg-zinc-700 text-zinc-100" : "text-zinc-400"}`}>
              {a === "demo" ? "Demo" : "Live"}
            </button>
          ))}
        </div>
      </div>
      {!data ? (
        <p className="mt-2 text-sm text-zinc-500">Loading…</p>
      ) : data.engines.length === 0 ? (
        <p className="mt-2 text-sm text-zinc-500">No closed autopilot trades on {account} yet.</p>
      ) : (
        <ul className="mt-2 space-y-1.5">
          {data.engines.map((e) => (
            <li key={e.engine} className="text-sm text-zinc-300">
              <span className="font-semibold text-zinc-100">{e.engine}:</span> <span className={`font-bold ${STYLE[e.status]}`}>{WORD[e.status]}</span> · {e.trades} trades · {e.winRatePct}% win ·{" "}
              <span className={e.netR >= 0 ? "text-emerald-400" : "text-rose-400"}>{e.netR >= 0 ? "+" : ""}{e.netR}R</span>
              {e.profitFactor !== null && ` · PF ${e.profitFactor}`}
              {e.lossStreak >= 3 && ` · ${e.lossStreak} losses in a row`}
              <span className="block text-xs text-zinc-500">{e.note}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
