"use client";

import { useEffect, useState } from "react";

type Cfg = Record<string, unknown>;

// The settings that decide what a trade looks like. If any differ, demo is not a true rehearsal of live.
const FIELDS: { key: string; label: string; show?: (v: unknown) => string }[] = [
  { key: "riskPerTradePct", label: "Risk per trade", show: (v) => `${v}%` },
  { key: "breakoutCorrelationCapEnabled", label: "Same-bet guard", show: onOff },
  { key: "breakoutSameBetStrict", label: "Strict same-bet block", show: onOff },
  { key: "growthLadderEnabled", label: "Growth ladder", show: onOff },
  { key: "londonStopMultiple", label: "London stop width", show: (v) => `${v}x` },
  { key: "maxConcurrentPositions", label: "Max open trades" },
  { key: "maxCorrelatedPositions", label: "Max same-bet trades" },
  { key: "maxDailyLossPct", label: "Daily loss limit", show: (v) => `${v}%` },
  { key: "maxConsecutiveLosses", label: "Losses before cooldown" },
  { key: "cooldownMinutes", label: "Cooldown (minutes)" },
  { key: "maxSpreadFractionOfStop", label: "Spread limit (fraction of stop)" },
  { key: "maxPriceDriftFractionOfStop", label: "Price drift limit (fraction of stop)" },
  { key: "autopilotMinLotMaxRiskPct", label: "Minimum-lot risk cap", show: (v) => `${v}%` },
  { key: "equityBrakeEnabled", label: "Equity brake", show: onOff },
  { key: "spreadGateEnabled", label: "Spread ceiling per pair", show: onOff },
  { key: "breakoutProtectionEnabled", label: "Breakout partial / break-even", show: onOff },
  { key: "positionManagementEnabled", label: "Position management", show: onOff },
  { key: "tokyoRiskPerTradePct", label: "Tokyo risk", show: (v) => `${v}%` },
  { key: "autopilotSources", label: "Trades allowed", show: (v) => (Array.isArray(v) && v.length ? v.join(", ") : "all") },
];

function onOff(v: unknown): string {
  return v ? "ON" : "OFF";
}

/** Live and demo side by side: shows "same" or exactly which settings differ, so demo results can be trusted for live. */
export function ParityCard() {
  const [data, setData] = useState<{ live: Cfg; demo: Cfg | null } | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/execution-config", { cache: "no-store" })
      .then((r) => r.json())
      .then((j: { live: Cfg; demo: Cfg | null }) => !cancelled && setData(j))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  if (!data?.demo) return null;
  const { live, demo } = data;
  const differing = FIELDS.filter((f) => JSON.stringify(live[f.key]) !== JSON.stringify(demo[f.key]));
  const fmt = (f: (typeof FIELDS)[number], cfg: Cfg) => (f.show ? f.show(cfg[f.key]) : String(cfg[f.key]));

  return (
    <details className="rounded-lg border border-white/10 bg-zinc-900/60 p-3 text-xs">
      <summary className="cursor-pointer select-none font-semibold text-zinc-300">
        Live vs demo settings:{" "}
        {differing.length === 0 ? <span className="text-emerald-400">all {FIELDS.length} the same ✓</span> : <span className="text-amber-300">{differing.length} different</span>}
      </summary>
      {differing.length > 0 && (
        <p className="mt-2 text-amber-300">Demo is not trading exactly like live. Differences are marked below, so judge demo results with care.</p>
      )}
      <table className="mt-2 w-full">
        <thead>
          <tr className="text-left text-zinc-500">
            <th className="py-1 font-medium">Setting</th>
            <th className="py-1 font-medium">Live</th>
            <th className="py-1 font-medium">Demo</th>
          </tr>
        </thead>
        <tbody>
          {FIELDS.map((f) => {
            const differs = differing.includes(f);
            return (
              <tr key={f.key} className={differs ? "bg-amber-500/10 text-amber-200" : "text-zinc-400"}>
                <td className="py-0.5 pr-2">{f.label}</td>
                <td className="py-0.5 pr-2">{fmt(f, live)}</td>
                <td className="py-0.5">{fmt(f, demo)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </details>
  );
}
