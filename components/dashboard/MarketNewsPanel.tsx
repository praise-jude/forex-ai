"use client";

import { useState } from "react";
import { usePolledResource } from "@/lib/hooks/usePolledResource";
import type { MarketNewsSnapshot } from "@/lib/market/marketNews";

const POLL_MS = 60_000;
const SHOWN_HEADLINES = 5;
const SHOWN_EVENTS = 3;
export const MARKET_NEWS_POLL_MS = POLL_MS;
export const fetchMarketNews = async (): Promise<MarketNewsSnapshot> => (await fetch("/api/market-news", { cache: "no-store" })).json();

const AI_PROBLEM: Partial<Record<MarketNewsSnapshot["reader"]["aiStatus"], string>> = {
  daily_limit: "AI news reading is resting until tomorrow (protecting your free chat limit). The sudden-move alarm still works.",
  free_limit: "The free AI limit is reached for now. The sudden-move alarm still works.",
  error: "The AI couldn't read the latest headlines. It will try again. The sudden-move alarm still works.",
  no_key: "AI news reading isn't set up. The sudden-move alarm still works.",
};

const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/**
 * News watch (lib/market/marketNews.ts): any pause on new trades, the next big scheduled
 * news, and the latest market-moving headlines in plain words.
 */
export function MarketNewsPanel() {
  const { data } = usePolledResource<MarketNewsSnapshot>("market-news", fetchMarketNews, POLL_MS);
  const [override, setOverride] = useState<MarketNewsSnapshot | null>(null);
  const news = override && data && override.reader.lastPollAt === data.reader.lastPollAt ? override : data;

  async function toggle() {
    if (!news) return;
    if (news.guardEnabled && !window.confirm("Turn off the news pause? Autopilot will keep opening trades during sudden moves and big news. You still get the alerts.")) return;
    const res = await fetch("/api/market-news", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: !news.guardEnabled }),
    });
    if (res.ok) setOverride((await res.json()) as MarketNewsSnapshot);
  }

  const problem = news ? AI_PROBLEM[news.reader.aiStatus] : undefined;
  const headlines = news?.headlines.filter((h) => h.importance !== "low").slice(0, SHOWN_HEADLINES) ?? [];

  return (
    <section className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-sky-300">📰 News watch</h2>
        <button
          type="button"
          disabled={!news}
          onClick={() => void toggle()}
          className="rounded border border-white/10 bg-zinc-900 px-2 py-1 text-[11px] font-semibold text-zinc-200 hover:bg-zinc-700 disabled:opacity-40"
        >
          News pause: {news ? (news.guardEnabled ? "ON" : "OFF") : "…"}
        </button>
      </div>

      {news?.pauses.map((p) => (
        <p key={`${p.reason}-${p.minutesLeft}`} className="mt-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-sm font-semibold text-rose-300">
          ⚠ {news.guardEnabled ? `New trades paused on ${p.pairs.join(", ")}` : `Danger on ${p.pairs.join(", ")}`} for {p.minutesLeft} min: {p.reason}
        </p>
      ))}

      {news && news.pauses.length === 0 && <p className="mt-2 text-sm text-zinc-300">✅ No danger right now.</p>}

      {news && news.upcoming.length > 0 && (
        <ul className="mt-2 flex flex-col gap-0.5 text-xs text-amber-300">
          {news.upcoming.slice(0, SHOWN_EVENTS).map((e) => (
            <li key={`${e.currency}-${e.event}-${e.timeMs}`}>
              📅 {new Date(e.timeMs).toLocaleDateString([], { weekday: "short" })} {time(e.timeMs)} · {e.currency}: {e.event}
            </li>
          ))}
        </ul>
      )}

      {headlines.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1.5 text-sm">
          {headlines.map((h) => (
            <li key={`${h.source}-${h.title}`}>
              <span className={h.importance === "high" ? "font-semibold text-rose-300" : "text-zinc-200"}>{h.summary ?? h.title}</span>
              <span className="block text-[11px] text-zinc-500">
                {h.source} · {time(h.at)}
                {h.assets.length > 0 ? ` · ${h.assets.join(", ")}` : ""}
              </span>
            </li>
          ))}
        </ul>
      )}

      {problem && <p className="mt-2 text-xs text-amber-300">⚠ {problem}</p>}
      {news && news.reader.lastPollAt !== null && news.reader.feedsOk === 0 && <p className="mt-2 text-xs text-amber-300">⚠ News sources can&apos;t be reached right now.</p>}
      {news && !news.reader.calendarOk && <p className="mt-2 text-xs text-amber-300">⚠ The news calendar can&apos;t be read, so autopilot won&apos;t avoid scheduled news. It keeps retrying.</p>}
      <p className="mt-2 text-xs text-zinc-500">News can pause new trades, but it never opens or closes one. Manual trades aren&apos;t blocked, so be careful during a warning.</p>
    </section>
  );
}
