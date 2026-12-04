"use client";

import { useState } from "react";

/** Shares the sign-up link with the phone's share sheet when there is one, otherwise copies it. */
export function ShareButton({ label = "Share" }: { label?: string }) {
  const [note, setNote] = useState<string | null>(null);

  async function share() {
    const url = `${window.location.origin}/account/signup`;
    const text = "Copy the Forex AI autopilot's London and Tokyo breakout trades. Create an account to get started.";
    try {
      if (navigator.share) {
        await navigator.share({ title: "Forex AI copy trading", text, url });
        return;
      }
      await navigator.clipboard.writeText(`${text} ${url}`);
      setNote("Link copied.");
    } catch (error) {
      // Closing the share sheet is not an error; anything else falls back to showing the link.
      if (error instanceof DOMException && error.name === "AbortError") return;
      setNote(url);
    }
  }

  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        onClick={() => void share()}
        className="rounded-md border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-xs font-medium text-sky-300 hover:bg-sky-500/20"
      >
        {label}
      </button>
      {note && <span className="break-all text-[11px] text-zinc-400">{note}</span>}
    </span>
  );
}
