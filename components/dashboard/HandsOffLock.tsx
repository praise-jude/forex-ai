"use client";

import { useState, type ReactNode } from "react";
import { usePolledResource } from "@/lib/hooks/usePolledResource";

// Mirrors lib/market/handsOffLock.ts's HandsOffStatus (that module reads the database, so
// it can't be imported into a client component).
interface HandsOffStatus {
  locked: boolean;
  lockedUntil: number | null;
  unlockAt: number | null;
}

const POLL_MS = 60_000;
const DAY_CHOICES = [7, 14, 30];
const fetchHandsOff = async (): Promise<HandsOffStatus> => (await fetch("/api/hands-off", { cache: "no-store" })).json();

const when = (ms: number) => new Date(ms).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/**
 * The hands-off lock (lib/market/handsOffLock.ts): a card to start it, and while it's on,
 * the manual trading panels are replaced by a calm "autopilot is trading" note. The server
 * refuses manual trades on its own, so hiding the panels is only for peace of mind.
 */
export function HandsOffGate({ children }: { children: ReactNode }) {
  const { data, setData } = usePolledResource<HandsOffStatus>("hands-off", fetchHandsOff, POLL_MS);
  const [busy, setBusy] = useState(false);
  if (!data) return <>{children}</>;

  async function send(body: object, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true);
    try {
      const res = await fetch("/api/hands-off", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (res.ok) setData((await res.json()) as HandsOffStatus);
    } finally {
      setBusy(false);
    }
  }

  if (!data.locked) {
    return (
      <>
        <section className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-3.5">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-sky-300">🔒 Hands-off lock</h2>
          <p className="mt-1.5 text-sm text-zinc-300">Let autopilot trade alone. Manual trading pauses on web and phone, and unlocking early takes 24 hours.</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {DAY_CHOICES.map((days) => (
              <button
                key={days}
                type="button"
                disabled={busy}
                onClick={() => void send({ action: "start", days }, `Lock manual trading for ${days} days? Autopilot keeps trading. Unlocking early takes 24 hours.`)}
                className="rounded border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-xs font-semibold text-sky-200 disabled:opacity-50"
              >
                Lock for {days} days
              </button>
            ))}
          </div>
        </section>
        {children}
      </>
    );
  }

  return (
    <section className="rounded-xl border border-sky-500/40 bg-gradient-to-br from-sky-500/10 to-emerald-500/5 p-4">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-sky-300">🔒 Hands-off · autopilot is trading for you</h2>
      <p className="mt-2 text-sm text-zinc-200">
        Manual trading is paused until <span className="font-semibold text-zinc-50">{when(data.lockedUntil!)}</span>. Autopilot keeps finding, checking and placing trades as normal.
      </p>
      {data.unlockAt !== null ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <p className="text-sm text-amber-300">Unlock asked for. Manual trading opens at {when(data.unlockAt)}.</p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void send({ action: "cancel_unlock" })}
            className="rounded border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300 disabled:opacity-50"
          >
            Keep the lock
          </button>
        </div>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={() => void send({ action: "request_unlock" }, "Ask to unlock? Manual trading opens again in 24 hours, and you can cancel before then.")}
          className="mt-3 rounded border border-white/15 bg-zinc-800 px-3 py-1.5 text-xs font-semibold text-zinc-300 disabled:opacity-50"
        >
          Ask to unlock (takes 24 hours)
        </button>
      )}
    </section>
  );
}
