"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

interface Ev {
  id: string;
  currency: string;
  title: string;
  impact: "high" | "medium" | "low" | "holiday";
  timeMs: number;
  forecast: string | null;
  previous: string | null;
}

const DAY = 24 * 60 * 60 * 1000;
const DOT: Record<Ev["impact"], string> = { high: "bg-rose-500", medium: "bg-amber-400", low: "bg-zinc-500", holiday: "bg-sky-400" };

export default function CalendarPage() {
  const [events, setEvents] = useState<Ev[] | null>(null);
  const [impact, setImpact] = useState<"" | "high" | "medium">("high");
  const [currency, setCurrency] = useState("");

  useEffect(() => {
    let cancelled = false;
    const now = Date.now();
    const params = new URLSearchParams({ from: String(now - DAY), to: String(now + 14 * DAY) });
    if (impact) params.set("impact", impact);
    if (currency) params.set("currency", currency);
    fetch(`/api/calendar?${params}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((j: { events: Ev[] }) => !cancelled && setEvents(j.events))
      .catch(() => !cancelled && setEvents([]));
    return () => {
      cancelled = true;
    };
  }, [impact, currency]);

  const days = new Map<string, Ev[]>();
  for (const e of events ?? []) {
    const key = new Date(e.timeMs).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short" });
    days.set(key, [...(days.get(key) ?? []), e]);
  }
  const select = "rounded-md border border-white/10 bg-zinc-800 px-2 py-1 text-sm";

  return (
    <main className="min-h-dvh bg-zinc-950 p-4 text-zinc-100 sm:p-5">
      <div className="mx-auto w-full max-w-3xl">
        <header className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold">Economic calendar</h1>
            <p className="text-sm text-zinc-500">Our own record of scheduled releases. Times are in your local time.</p>
          </div>
          <Link href="/dashboard" className="rounded-md border border-white/10 bg-zinc-800 px-3 py-1.5 text-sm text-zinc-300 hover:bg-zinc-700">
            ← Dashboard
          </Link>
        </header>

        <div className="mt-4 flex gap-2">
          <select className={select} value={impact} onChange={(e) => setImpact(e.target.value as "" | "high" | "medium")} aria-label="Impact">
            <option value="high">High impact</option>
            <option value="medium">Medium impact</option>
            <option value="">All impact</option>
          </select>
          <select className={select} value={currency} onChange={(e) => setCurrency(e.target.value)} aria-label="Currency">
            <option value="">All currencies</option>
            {["USD", "EUR", "GBP", "JPY", "AUD", "CAD", "CHF", "NZD"].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </div>

        {events === null ? (
          <p className="mt-6 text-sm text-zinc-500">Loading…</p>
        ) : events.length === 0 ? (
          <p className="mt-6 text-sm text-zinc-500">No events in this window yet. The calendar fills as the weekly feed is read.</p>
        ) : (
          [...days].map(([day, list]) => (
            <section key={day} className="mt-5">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-400">{day}</h2>
              <ul className="mt-2 divide-y divide-white/5 rounded-xl border border-white/10 bg-zinc-900">
                {list.map((e) => (
                  <li key={e.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                    <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${DOT[e.impact]}`} title={e.impact} />
                    <span className="w-12 shrink-0 tabular-nums text-zinc-400">{new Date(e.timeMs).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}</span>
                    <span className="w-10 shrink-0 font-semibold">{e.currency}</span>
                    <span className="min-w-0 flex-1 truncate">{e.title}</span>
                    <span className="shrink-0 text-xs text-zinc-500">
                      {e.forecast ? `F ${e.forecast}` : ""} {e.previous ? `P ${e.previous}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
        <p className="mt-6 text-[11px] text-zinc-600">F = forecast, P = previous. Source: the public weekly feed; for personal use only.</p>
      </div>
    </main>
  );
}
