"use client";

import { useEffect, useState } from "react";

interface CustomerSignal {
  id: string;
  pair: string;
  direction: "long" | "short";
  entry: number;
  stopLoss: number;
  takeProfit: number;
  takeProfit2: number;
  riskReward: number;
  tier: "strong_buy" | "buy";
  timeframe: string;
  session: string;
  strategy: string;
  createdAt: number;
}

interface CustomerFeed {
  asOf: number;
  signals: CustomerSignal[];
  watchlist: { pair: string; bid: number | null; ask: number | null }[];
  news: {
    headlines: { title: string; source: string; link: string; at: number }[];
    upcoming: { currency: string; event: string; timeMs: number }[];
  };
}

const POLL_MS = 15_000;

function price(pair: string, n: number | null): string {
  if (n === null) return "—";
  return n.toFixed(pair.includes("JPY") ? 3 : pair === "USOIL" ? 2 : 5);
}

function ago(ms: number): string {
  const mins = Math.max(0, Math.round((Date.now() - ms) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  return `${Math.round(mins / 60)} h ago`;
}

/** The customer's read-only view: trade ideas, live prices, and news. Nothing here can place a trade. */
export function CustomerSignals() {
  const [feed, setFeed] = useState<CustomerFeed | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await fetch("/api/account/signals", { cache: "no-store" });
        if (res.status === 402) {
          // Billing is on and this customer has not paid (or their time ran out): show the server's own words.
          const body = (await res.json().catch(() => null)) as { message?: string } | null;
          if (!cancelled) {
            setFeed(null);
            setError(body?.message ?? "Subscribe to see trade ideas.");
          }
          return;
        }
        if (!res.ok) throw new Error(res.status === 401 ? "Please sign in again." : "Could not load signals.");
        const json = (await res.json()) as CustomerFeed;
        if (!cancelled) {
          setFeed(json);
          setError(null);
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Could not load signals.");
      }
    }
    void load();
    const id = setInterval(load, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  return (
    <div className="mt-6 flex flex-col gap-5">
      <section>
        <h2 className="text-sm font-semibold text-zinc-200">Trade ideas (last 24 hours)</h2>
        {error && <p className="mt-2 text-xs text-rose-400">{error}</p>}
        {!feed && !error && <p className="mt-2 text-xs text-zinc-500">Loading…</p>}
        {feed && feed.signals.length === 0 && (
          <p className="mt-2 rounded-lg border border-white/10 bg-zinc-900 p-3 text-xs text-zinc-400">
            No trade ideas right now. Ideas appear when a setup forms, mostly in the London session (8am to noon Nigeria time).
          </p>
        )}
        <ul className="mt-2 flex flex-col gap-2">
          {feed?.signals.map((s) => (
            <li key={s.id} className="rounded-lg border border-white/10 bg-zinc-900 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold">
                  {s.pair}{" "}
                  <span className={s.direction === "long" ? "text-emerald-400" : "text-rose-400"}>
                    {s.direction === "long" ? "BUY" : "SELL"}
                  </span>
                </span>
                <span className="text-[11px] text-zinc-500">
                  {s.strategy} · {s.timeframe} · {ago(s.createdAt)}
                </span>
              </div>
              <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
                <div>
                  <dt className="text-zinc-500">Entry</dt>
                  <dd className="font-mono">{price(s.pair, s.entry)}</dd>
                </div>
                <div>
                  <dt className="text-zinc-500">Stop loss</dt>
                  <dd className="font-mono text-rose-300">{price(s.pair, s.stopLoss)}</dd>
                </div>
                <div>
                  <dt className="text-zinc-500">Take profit</dt>
                  <dd className="font-mono text-emerald-300">{price(s.pair, s.takeProfit)}</dd>
                </div>
                <div>
                  <dt className="text-zinc-500">Reward : risk</dt>
                  <dd className="font-mono">{s.riskReward.toFixed(2)}</dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      </section>

      {feed && (
        <section>
          <h2 className="text-sm font-semibold text-zinc-200">Prices</h2>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {feed.watchlist.map((w) => (
              <div key={w.pair} className="rounded-lg border border-white/10 bg-zinc-900 p-2.5 text-xs">
                <div className="font-semibold">{w.pair}</div>
                <div className="font-mono text-zinc-400">
                  {price(w.pair, w.bid)} / {price(w.pair, w.ask)}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {feed && (feed.news.upcoming.length > 0 || feed.news.headlines.length > 0) && (
        <section>
          <h2 className="text-sm font-semibold text-zinc-200">News</h2>
          {feed.news.upcoming.length > 0 && (
            <ul className="mt-2 flex flex-col gap-1 text-xs text-amber-300">
              {feed.news.upcoming.map((e) => (
                <li key={`${e.currency}-${e.event}-${e.timeMs}`}>
                  {new Date(e.timeMs).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })} · {e.currency}: {e.event}
                </li>
              ))}
            </ul>
          )}
          <ul className="mt-2 flex flex-col gap-1.5 text-xs">
            {feed.news.headlines.map((h) => (
              <li key={h.link}>
                <a href={h.link} target="_blank" rel="noreferrer noopener" className="text-zinc-300 hover:underline">
                  {h.title}
                </a>
                <span className="ml-1 text-zinc-600">{h.source}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="text-[11px] leading-relaxed text-zinc-500">
        Trade ideas are information only, not financial advice, and nothing here places a trade for you. Trading forex and oil
        is risky and you can lose money. Never risk money you cannot afford to lose, and always use a stop loss.
      </p>
    </div>
  );
}
