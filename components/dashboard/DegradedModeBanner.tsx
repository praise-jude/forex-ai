"use client";

import { useEffect, useState } from "react";
import { usePolledResource } from "@/lib/hooks/usePolledResource";
import { PAIRS } from "@/lib/market/types";
import { isMarketClosed } from "@/lib/market/marketHours";
import { isCrypto, isStock, isVolatilityIndex } from "@/lib/market/symbols";
import { isThinMarketHoliday } from "@/lib/market/thinHoliday";

/** No price for this long, while the broker says it is connected and a market is open, means the prices are stuck. */
const STALE_AFTER_MS = 90_000;
const WEEKLY_PAIRS = PAIRS.filter((pair) => !isCrypto(pair) && !isStock(pair) && !isVolatilityIndex(pair));

type ConnectionStatus = "live" | "reconnecting" | "disconnected";

interface StatusResponse {
  status: ConnectionStatus;
  lastUpdateAt: number | null;
}

// Same key as ConnectionStatus.tsx -- usePolledResource shares one interval/fetch across
// every subscriber on a given key, so this costs nothing extra on top of the header dot
// that's already polling this endpoint.
const POLL_INTERVAL_MS = 2000;

async function fetchStatus(): Promise<StatusResponse> {
  const res = await fetch("/api/connection-status");
  return res.json();
}

function formatDowntime(sinceMs: number, nowMs: number): string {
  const minutes = Math.max(0, Math.round((nowMs - sinceMs) / 60_000));
  if (minutes < 1) return "under a minute";
  if (minutes === 1) return "1 minute";
  return `${minutes} minutes`;
}

/**
 * The small header dot (ConnectionStatus.tsx) is easy to miss, especially on mobile
 * viewports or once scrolled past -- a real incident (2026-09-17: the live account's
 * broker session dropped for over an hour, root-caused to a Deriv-side hold outside this
 * app's control) showed the operator only noticed by chance, well after auto-trading had
 * already gone quiet. This is the loud, impossible-to-scroll-past counterpart: renders
 * nothing at all while connected (so it never competes for attention on a normal day),
 * and a full-width banner the moment MT5 is genuinely DISCONNECTED (not the brief,
 * usually self-resolving RECONNECTING state, which the header dot already covers without
 * needing to alarm anyone).
 *
 * Downtime duration is derived from the API's own `lastUpdateAt` (last time it was known
 * good) rather than tracked in local component state -- same approximation
 * ConnectionStatus.tsx's "updated Xs ago" already relies on, and it sidesteps keeping any
 * client-side "when did this start" memory across renders/remounts.
 *
 * Deliberately does NOT offer a "trade now" button -- during a real broker-bridge outage
 * this app's own execute path is equally unable to reach the broker, so a button that
 * would just fail is worse than no button. The real fallback is manual: the numbers
 * already shown on every signal card (entry/SL/TP) are exactly what's needed to place
 * the same trade directly in the MT5 app/Deriv web trader, which doesn't go through this
 * app's connection at all.
 */
export function DegradedModeBanner() {
  const { data } = usePolledResource("connection-status", fetchStatus, POLL_INTERVAL_MS);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const tickId = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tickId);
  }, []);

  if (!data) return null;
  if (data.status === "live" && data.lastUpdateAt !== null && now - data.lastUpdateAt > STALE_AFTER_MS && !isThinMarketHoliday(now) && !WEEKLY_PAIRS.every((pair) => isMarketClosed(pair, now))) {
    return (
      <div className="border-b border-amber-900/60 bg-amber-950/60 px-4 py-3 sm:px-5" role="alert">
        <p className="text-sm font-semibold text-amber-300">Prices look stuck: no new price for {formatDowntime(data.lastUpdateAt, now)}.</p>
        <p className="mt-0.5 text-xs text-amber-200/80">The broker says it is connected, but nothing new has arrived. Refresh the page. If it stays like this, check the trades in your MT5 app.</p>
      </div>
    );
  }
  if (data.status !== "disconnected") return null;

  return (
    <div className="border-b border-rose-900/60 bg-rose-950/60 px-4 py-3 sm:px-5" role="alert">
      <p className="text-sm font-semibold text-rose-300">
        MT5 disconnected{data.lastUpdateAt ? ` for ${formatDowntime(data.lastUpdateAt, now)}` : ""} — auto-trading is paused.
      </p>
      <p className="mt-0.5 text-xs text-rose-200/80">
        This app can&apos;t reach your broker right now, so nothing here can place trades either. If a signal below looks worth
        taking, open it in your MT5 app or Deriv&apos;s web trader and place it manually using the entry/SL/TP shown on the card.
      </p>
    </div>
  );
}
