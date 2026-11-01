"use client";

import { useState } from "react";
import { TRADING_TERM_KEYS, TRADING_TERMS, type TradingTerm } from "@/lib/market/tradingTerms";

/** A small ? beside a word: tap it for the meaning. `alignRight` keeps a box near the
 * right edge of the screen from running off it. */
export function TermHelp({ term, alignRight = false }: { term: TradingTerm; alignRight?: boolean }) {
  const [open, setOpen] = useState(false);
  const { title, meaning, example } = TRADING_TERMS[term];

  return (
    <span className="relative inline-block">
      <button
        type="button"
        aria-label={`What does ${title} mean?`}
        aria-expanded={open}
        onClick={(e) => {
          // These sit inside <label>s: without this the tap would also focus the input.
          e.preventDefault();
          setOpen((prev) => !prev);
        }}
        className="ml-1 h-4 w-4 rounded-full border border-white/20 text-[10px] font-bold leading-none text-zinc-300 hover:bg-zinc-700"
      >
        ?
      </button>
      {open && (
        <span className={`absolute top-5 z-20 block w-60 max-w-[70vw] rounded-lg border border-white/10 bg-zinc-900 p-2.5 text-xs font-normal normal-case text-zinc-300 shadow-lg ${alignRight ? "right-0" : "left-0"}`}>
          <span className="block font-semibold text-zinc-100">{title}</span>
          <span className="mt-1 block">{meaning}</span>
          <span className="mt-1 block text-zinc-400">Example: {example}</span>
        </span>
      )}
    </span>
  );
}

/** The whole dictionary, closed by default so it doesn't push the dashboard down. */
export function TradingWordsCard() {
  return (
    <details className="rounded-xl border border-white/10 bg-zinc-900 p-3.5">
      <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-zinc-300">📖 Trading words</summary>
      <dl className="mt-2 flex flex-col gap-2.5">
        {TRADING_TERM_KEYS.map((key) => (
          <div key={key}>
            <dt className="text-sm font-semibold text-zinc-100">{TRADING_TERMS[key].title}</dt>
            <dd className="text-sm text-zinc-300">{TRADING_TERMS[key].meaning}</dd>
            <dd className="text-xs text-zinc-500">Example: {TRADING_TERMS[key].example}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
