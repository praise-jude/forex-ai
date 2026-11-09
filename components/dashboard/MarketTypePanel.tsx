"use client";

import { usePolledResource } from "@/lib/hooks/usePolledResource";
import { REGIME_LABEL } from "@/lib/market/noTradeReason";
import type { HigherTimeframeTrends, MarketRegime, Pair } from "@/lib/market/types";

const POLL_MS = 60_000;

interface MarketTypeRow {
  pair: Pair;
  regime: MarketRegime | null;
  trends: Pick<HigherTimeframeTrends, "h1" | "h4" | "d1">;
}

// Same reading as the Market signs check (marketSigns.ts's sidewaysSign): a clear trend is
// good, sideways is bad, anything jumpy or quiet is a caution.
const REGIME_TEXT: Record<MarketRegime, string> = {
  strong_uptrend: "text-emerald-300",
  strong_downtrend: "text-emerald-300",
  range: "text-rose-300",
  consolidation: "text-rose-300",
  breakout: "text-amber-300",
  high_volatility: "text-amber-300",
  news_driven: "text-amber-300",
  low_volatility: "text-amber-300",
};

const ARROW: Record<"bullish" | "bearish" | "neutral", { icon: string; className: string }> = {
  bullish: { icon: "▲", className: "text-emerald-400" },
  bearish: { icon: "▼", className: "text-rose-400" },
  neutral: { icon: "–", className: "text-zinc-500" },
};

/** Every pair's market type (trending / sideways / ...) and 1h/4h/1d trend at a glance.
 * Was only inside SMC's prediction card, so it vanished when SMC was switched off. */
export function MarketTypePanel() {
  const { data } = usePolledResource<{ pairs?: MarketTypeRow[] }>(
    "market-types",
    async () => (await fetch("/api/market-types", { cache: "no-store" })).json(),
    POLL_MS
  );
  if (!data?.pairs) return null;

  return (
    <section className="rounded-xl border border-white/10 bg-zinc-900 p-3.5">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-400">Market type</h2>
      <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
        {data.pairs.map((row) => (
          <div key={row.pair} className="flex items-center justify-between gap-2 rounded-lg bg-zinc-800/60 px-2.5 py-1.5 text-sm">
            <span className="font-semibold text-zinc-200">{row.pair}</span>
            <span className={row.regime ? REGIME_TEXT[row.regime] : "text-zinc-500"}>{row.regime ? REGIME_LABEL[row.regime] : "Not known yet"}</span>
            <span className="flex gap-1.5 text-[11px] text-zinc-500">
              {(["h1", "h4", "d1"] as const).map((tf) => (
                <span key={tf}>
                  {tf === "h1" ? "1h" : tf === "h4" ? "4h" : "1d"} <span className={ARROW[row.trends[tf]].className}>{ARROW[row.trends[tf]].icon}</span>
                </span>
              ))}
            </span>
          </div>
        ))}
      </div>
      <p className="mt-2 text-[11px] text-zinc-500">
        From the 15-minute candles. Sideways means no clear direction, so stops get hit more easily. Arrows: ▲ up, ▼ down, – no clear trend.
      </p>
    </section>
  );
}
