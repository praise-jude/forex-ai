"use client";

import { useCallback, useEffect, useState } from "react";
import type { TradingReadiness } from "@/lib/market/tradingReadiness";

/**
 * "Why no trade?" -- one tap answers the question the operator kept asking ("nothing
 * fired, is something wrong?"): the readiness checklist (Engine Mode, broker, lock, kill
 * switch, risk halt, engines, session) with a plain fix for anything blocking, each
 * pair's latest per-engine reason, and the last few autopilot attempts. Reads
 * /api/why-no-trade (lib/market/tradingReadiness.ts); never changes anything.
 */
export function WhyNoTradeButton() {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<TradingReadiness | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/why-no-trade", { cache: "no-store" });
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      setData((await res.json()) as TradingReadiness);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load the status");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          void load();
        }}
        className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-sm font-medium text-amber-300 hover:bg-amber-500/20"
      >
        Why no trade?
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-3 sm:p-6" onClick={() => setOpen(false)}>
          <div
            role="dialog"
            aria-label="Why no trade"
            className="flex w-full max-w-xl flex-col gap-4 rounded-xl border border-white/10 bg-zinc-900 p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-zinc-100">Why no trade?</h2>
              <div className="flex gap-2">
                <button type="button" onClick={() => void load()} className="rounded-md border border-white/10 bg-zinc-800 px-2.5 py-1 text-xs text-zinc-300 hover:bg-zinc-700">
                  {loading ? "Checking…" : "Refresh"}
                </button>
                <button type="button" onClick={() => setOpen(false)} className="rounded-md border border-white/10 bg-zinc-800 px-2.5 py-1 text-xs text-zinc-300 hover:bg-zinc-700">
                  Close
                </button>
              </div>
            </div>

            {error && <p className="text-sm text-rose-400">{error}</p>}
            {!data && !error && <p className="text-sm text-zinc-500">Checking…</p>}

            {data && (
              <>
                <p
                  className={`rounded-lg border px-3 py-2 text-sm font-semibold ${
                    data.ready ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300" : "border-rose-500/40 bg-rose-500/10 text-rose-300"
                  }`}
                >
                  {data.ready
                    ? "✅ The autopilot is ready — it will trade as soon as a setup scores high enough."
                    : "❌ Something is stopping the autopilot — fix the red items below."}
                </p>

                <ul className="flex flex-col gap-1.5 text-sm">
                  {data.items.map((item) => (
                    <li key={item.label} className="flex gap-2">
                      <span className="shrink-0">{item.ok ? "✅" : "❌"}</span>
                      <span className="min-w-0">
                        <span className={item.ok ? "text-zinc-300" : "font-semibold text-rose-300"}>{item.label}</span>
                        {item.fix && <span className="block text-amber-300">→ {item.fix}</span>}
                      </span>
                    </li>
                  ))}
                </ul>

                <div>
                  <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-zinc-500">What each pair is waiting for (15m)</h3>
                  <ul className="flex flex-col gap-2 text-sm">
                    {data.pairs.map((p) => (
                      <li key={p.pair} className="rounded-lg border border-white/5 bg-zinc-950/50 px-3 py-2">
                        <span className="font-semibold text-zinc-100">{p.pair}</span>
                        {p.lines.map((line) => (
                          <span key={line} className={`block ${line.includes("SIGNAL") ? "text-emerald-300" : "text-zinc-400"}`}>
                            {line}
                          </span>
                        ))}
                      </li>
                    ))}
                  </ul>
                </div>

                <div>
                  <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-zinc-500">Last autopilot attempts</h3>
                  {data.recentAttempts.length === 0 ? (
                    <p className="text-sm text-zinc-500">None since the app last restarted — no signal has reached the autopilot yet.</p>
                  ) : (
                    <ul className="flex flex-col gap-1 text-sm text-zinc-300">
                      {data.recentAttempts.map((a) => (
                        <li key={a}>{a}</li>
                      ))}
                    </ul>
                  )}
                </div>

                <p className="text-[11px] text-zinc-600">Checked {new Date(data.checkedAt).toLocaleTimeString()}.</p>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
