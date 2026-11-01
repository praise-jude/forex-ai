"use client";

import { usePolledResource } from "@/lib/hooks/usePolledResource";
import type { MarketSign, SignTone } from "@/lib/market/marketSigns";
import type { Pair } from "@/lib/market/types";

const POLL_MS = 30_000;

const TONE_ICON: Record<SignTone, string> = { good: "✅", caution: "⚠️", bad: "🛑", waiting: "⏳" };
const TONE_TEXT: Record<SignTone, string> = { good: "text-emerald-300", caution: "text-amber-300", bad: "text-rose-300", waiting: "text-zinc-400" };

/** What to look at before placing a manual trade (lib/market/marketSigns.ts). */
export function MarketSigns({ pair, direction }: { pair: Pair; direction: "long" | "short" }) {
  const url = `/api/market-signs?pair=${encodeURIComponent(pair)}&direction=${direction}`;
  const { data } = usePolledResource<{ signs?: MarketSign[] }>(`market-signs:${pair}:${direction}`, async () => (await fetch(url, { cache: "no-store" })).json(), POLL_MS);
  if (!data?.signs) return null;

  return (
    <section className="w-full rounded-lg border border-white/10 bg-zinc-800/60 px-2.5 py-2">
      <h3 className="text-[11px] font-semibold uppercase tracking-wide text-zinc-300">
        🔎 Market signs: {pair} {direction === "long" ? "Buy" : "Sell"}
      </h3>
      <ul className="mt-1.5 flex flex-col gap-1.5">
        {data.signs.map((sign) => (
          <li key={sign.key}>
            <p className={`text-sm font-semibold ${TONE_TEXT[sign.tone]}`}>
              {TONE_ICON[sign.tone]} {sign.title}
            </p>
            <p className="text-xs text-zinc-400">{sign.detail}</p>
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-[11px] text-zinc-500">These are signs, not guarantees. A trade can still lose when all of them look good.</p>
    </section>
  );
}
