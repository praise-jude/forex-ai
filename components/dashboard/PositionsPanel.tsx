"use client";

import { memo, useEffect, useState } from "react";
import type { AccountKey, OpenPosition, Pair, PositionRiskAssessment } from "@/lib/market/types";
import { formatDurationRange, formatPrice } from "@/lib/market/format";
import { decimals } from "@/lib/market/symbols";
import { usePolledResource } from "@/lib/hooks/usePolledResource";
import type { DurationStats } from "@/lib/market/tradeJournal";
import { tradeLight, type TradeLightState } from "@/lib/market/tradeLight";
import type { HabitsSnapshot } from "@/lib/market/tradingHabits";
import { fetchHabits, HABITS_POLL_MS } from "./HabitsCard";

interface PositionsResponse {
  account: AccountKey;
  positions: OpenPosition[];
  risk: Record<string, PositionRiskAssessment>;
  tradesToday: number;
}

// 1s, not the 7s every other poller here uses -- confirmed real user request: the P/L
// number should feel like it's actually counting, the way Exness's own platform does,
// not visibly jumping every few seconds. Safe to poll this fast because the data behind
// it (getOpenPositions) is a cheap read of MetaApi's own already-synced local terminal
// state, never a live broker round-trip -- see metaApiConnection.ts's own doc comment
// on terminalState.positions.
const POLL_INTERVAL_MS = 1000;

const LIGHT_TEXT: Record<TradeLightState, string> = { good: "text-emerald-400", watch: "text-amber-400", stop: "text-rose-400" };
const LIGHT_DOT: Record<TradeLightState, string> = { good: "animate-pulse bg-emerald-400", watch: "bg-amber-400", stop: "animate-pulse bg-rose-500" };

/** Green blinks, STOP pulses, WATCH stays still (lib/market/tradeLight.ts). */
function TradeLightBadge({ risk }: { risk: PositionRiskAssessment }) {
  const light = tradeLight(risk);
  return (
    <div className="mt-1.5">
      <div className={`flex items-center gap-1.5 text-sm font-bold ${LIGHT_TEXT[light.state]}`}>
        <span className={`h-3 w-3 rounded-full ${LIGHT_DOT[light.state]}`} />
        {light.label}
      </div>
      <p className="text-[11px] leading-tight text-zinc-400">{light.detail}</p>
    </div>
  );
}

const RISK_BADGE_CLASS: Record<PositionRiskAssessment["level"], string> = {
  aligned: "bg-zinc-700/60 text-zinc-400",
  caution: "bg-amber-500/15 text-amber-400",
  warning: "bg-rose-500/15 text-rose-400",
};

const RISK_BADGE_LABEL: Record<PositionRiskAssessment["level"], string> = {
  aligned: "Aligned",
  caution: "Caution",
  warning: "Warning",
};

// "Xm Ys" while under an hour (matches the 1s poll's own "feels like it's counting"
// intent, same as the P/L figure above), "Xh Ym" beyond that -- no days tier, since a
// position genuinely open for over a day is already well past the point where minute
// precision matters.
function formatDuration(openedAt: number, now: number): string {
  const totalSeconds = Math.max(0, Math.floor((now - openedAt) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}

// Real closed-trade duration data changes only when a trade actually closes -- a rare
// event relative to POLL_INTERVAL_MS's 1s cadence, so this gets its own far slower
// interval, same as PriceChart.tsx's own DURATION_STATS_POLL_MS.
const DURATION_POLL_MS = 5 * 60_000;

async function fetchDurationStatsForPair(pair: Pair): Promise<DurationStats> {
  const res = await fetch(`/api/trade-journal/duration?pair=${encodeURIComponent(pair)}`);
  return res.json();
}

/** Whether an open, currently-losing position has already run longer than 75% of past
 * trades on this pair took to hit their own stop -- a real, data-grounded "this is
 * taking longer than usual to turn around" cue for the operator to review manually,
 * never an automated close (see this feature's own request: "enable me to stop the
 * trade if it's moving out of my direction" -- the app surfaces the signal, the human
 * decides). Requires openedAt (undefined for a position opened outside this app, see
 * OpenPosition's own doc comment) and a calibrated stop-loss bucket; returns false
 * (never a guess) when either is missing. */
function isRunningLongForALoss(position: OpenPosition, stats: DurationStats | null, now: number): boolean {
  if (position.profit >= 0 || position.openedAt === undefined) return false;
  if (stats?.stopLoss.status !== "calibrated" || stats.stopLoss.p75Ms === null) return false;
  return now - position.openedAt > stats.stopLoss.p75Ms;
}

// Quick nudge for the Adjust panel's +/- buttons below -- 0.1% of the position's own
// live current price per click, a simple, pair-agnostic default that scales sensibly
// whether the price is ~1.3 (GBP/USD) or ~84,000 (BTC/USD), without needing a per-
// instrument-tuned step size this app has no real data to justify. Operator request,
// 2026-09-24: "add a sign of + to add and - to reduce... easy for me to navigate
// freely" -- the manual number input stays available for an exact value, this is
// purely a faster way to nudge up/down without typing a whole new price.
const NUDGE_FRACTION = 0.001;

function nudgeValue(currentInput: string, currentPrice: number, pair: Pair, direction: 1 | -1): string {
  const parsed = Number(currentInput);
  const base = currentInput.trim() !== "" && Number.isFinite(parsed) ? parsed : currentPrice;
  const step = currentPrice * NUDGE_FRACTION;
  return (base + direction * step).toFixed(decimals(pair));
}

// Real dollar P/L the CURRENT text in an SL/TP field would produce if hit, measured from
// the position's own real entry (openPrice) -- same contractSize * priceDiff * lots math
// positionSizing.ts's own risk-dollar calculations use, just run in reverse (price -> $,
// not $ -> price). Operator request, 2026-09-24: "counting in USD... when adjusting or
// adding" -- a raw price alone doesn't say what a nudge actually costs/gains in real
// money. Returns null when it can't be computed honestly (empty/invalid input, or
// contractSize not yet available from the broker) rather than showing a fabricated
// number -- see OpenPosition.contractSize's own doc comment.
function dollarIfHit(input: string, position: OpenPosition): number | null {
  const target = Number(input);
  if (input.trim() === "" || !Number.isFinite(target) || position.contractSize === undefined) return null;
  const diff = position.direction === "long" ? target - position.openPrice : position.openPrice - target;
  return diff * position.contractSize * position.lots;
}

function PositionRow({ position, risk, showLight, now }: { position: OpenPosition; risk: PositionRiskAssessment | undefined; showLight: boolean; now: number }) {
  const isLong = position.direction === "long";
  const inProfit = position.profit >= 0;
  const [closing, setClosing] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  const [savingLevels, setSavingLevels] = useState(false);
  const [stopLossInput, setStopLossInput] = useState(() => (position.stopLoss !== undefined ? String(position.stopLoss) : ""));
  const [takeProfitInput, setTakeProfitInput] = useState(() => (position.takeProfit !== undefined ? String(position.takeProfit) : ""));

  // Real operator request, 2026-09-23: "always adjust on a trade that's on -- adjust my
  // position on trade", separate from the SL/TP fields on ManualTradeWidget (those only
  // ever apply before Place Buy/Sell, never to a position already running). Prefills
  // from the position's own live broker-side levels each time the panel is opened, not
  // stale state left over from a prior open -- see the two useState initializers above,
  // which only run once per mount, so this re-syncs on each toggle-open instead.
  function openAdjustPanel() {
    setStopLossInput(position.stopLoss !== undefined ? String(position.stopLoss) : "");
    setTakeProfitInput(position.takeProfit !== undefined ? String(position.takeProfit) : "");
    setAdjusting(true);
  }

  async function saveLevels() {
    const stopLoss = stopLossInput.trim() === "" ? undefined : Number(stopLossInput);
    const takeProfit = takeProfitInput.trim() === "" ? undefined : Number(takeProfitInput);
    if (stopLoss === undefined && takeProfit === undefined) {
      window.alert("Enter a stop-loss and/or take-profit price first.");
      return;
    }
    if ((stopLoss !== undefined && !Number.isFinite(stopLoss)) || (takeProfit !== undefined && !Number.isFinite(takeProfit))) {
      window.alert("Stop-loss and take-profit must be numbers.");
      return;
    }
    setSavingLevels(true);
    try {
      const res = await fetch(`/api/positions/${encodeURIComponent(position.id)}/modify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stopLoss, takeProfit }),
      });
      const responseBody = await res.json().catch(() => null);
      if (!res.ok || responseBody?.success === false) {
        window.alert(`Couldn't adjust ${position.pair}: ${responseBody?.error ?? responseBody?.message ?? "unknown error"}`);
        return;
      }
      if (responseBody?.trailingArmed) {
        window.alert(
          `${position.pair} adjusted. Note: a trailing stop is already active on this position -- the broker may move the stop again on its own from here.`
        );
      }
      setAdjusting(false);
      // No local state mutation on success -- PositionsPanel's own 1s poll picks up the
      // real new levels within a second, same as closeThisPosition's own comment above.
    } catch (error) {
      window.alert(`Couldn't adjust ${position.pair}: ${error instanceof Error ? error.message : "network error"}`);
    } finally {
      setSavingLevels(false);
    }
  }

  // Real operator request: bank a winning trade's profit right now rather than wait for
  // its take-profit to be hit (or reverse first) -- a genuine early-exit decision, not
  // an emergency stop, so this is deliberately separate from EmergencyStopControl.tsx's
  // "close ALL positions" panic button. Confirmed the same way that one is, since this
  // is equally irreversible once sent.
  async function closeThisPosition() {
    if (!window.confirm(`Close this ${position.pair} ${isLong ? "long" : "short"} now at ${inProfit ? "+" : ""}${position.profit.toFixed(2)}? This cannot be undone.`)) {
      return;
    }
    setClosing(true);
    try {
      const res = await fetch(`/api/positions/${encodeURIComponent(position.id)}/close`, { method: "POST" });
      const body = await res.json().catch(() => null);
      if (!res.ok || body?.success === false) {
        window.alert(`Couldn't close ${position.pair}: ${body?.message ?? "unknown error"}`);
      }
      // No local state mutation on success -- PositionsPanel's own 1s poll picks up the
      // real closed state within a second, the same source of truth every other field
      // on this row already reads from.
    } catch (error) {
      window.alert(`Couldn't close ${position.pair}: ${error instanceof Error ? error.message : "network error"}`);
    } finally {
      setClosing(false);
    }
  }
  // "Lock profit": moves the stop loss to lock in half of the current open profit
  // (lib/market/profitGuard.ts), so the trade can't turn into a loss; TP is untouched.
  const [locking, setLocking] = useState(false);
  async function lockProfit() {
    setLocking(true);
    try {
      const res = await fetch(`/api/positions/${encodeURIComponent(position.id)}/lock-profit`, { method: "POST" });
      const body = await res.json().catch(() => null);
      if (!res.ok) window.alert(`Couldn't lock profit on ${position.pair}: ${body?.error ?? "unknown error"}`);
    } catch (error) {
      window.alert(`Couldn't lock profit on ${position.pair}: ${error instanceof Error ? error.message : "network error"}`);
    } finally {
      setLocking(false);
    }
  }
  const { data: durationStats } = usePolledResource<DurationStats>(
    `duration:${position.pair}`,
    () => fetchDurationStatsForPair(position.pair),
    DURATION_POLL_MS
  );
  const runningLong = isRunningLongForALoss(position, durationStats ?? null, now);
  // Whichever side is actually relevant right now: a losing position wants to know how
  // long losses on this pair typically take to hit stop (the "how much longer might
  // this drag on" question); a winning one wants the take-profit window instead. Never
  // both at once -- showing the side that doesn't match the current direction of travel
  // would just be noise.
  const relevantBucket = inProfit ? durationStats?.takeProfit : durationStats?.stopLoss;
  const stopLossDollar = adjusting ? dollarIfHit(stopLossInput, position) : null;
  const takeProfitDollar = adjusting ? dollarIfHit(takeProfitInput, position) : null;

  return (
    <li className="rounded-lg border border-white/10 bg-zinc-800/60 p-2.5 text-xs">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <span className={`font-semibold ${isLong ? "text-emerald-400" : "text-rose-400"}`}>{isLong ? "LONG" : "SHORT"}</span>
          <span className="font-semibold text-zinc-100">{position.pair}</span>
        </div>
        <span className={`tabular-nums font-semibold ${inProfit ? "text-emerald-400" : "text-rose-400"}`}>
          {inProfit ? "+" : ""}
          {position.profit.toFixed(2)}
        </span>
      </div>
      {showLight && risk && <TradeLightBadge risk={risk} />}
      {position.stopLoss !== undefined && position.takeProfit !== undefined && (
        <p className="mt-1 text-[11px] text-zinc-500">
          {position.placedBy === "autopilot" ? "Autopilot's tested plan" : "Tested plan"}: let it reach its stop or its target. Closing early is what cut wins short before.
        </p>
      )}
      <div className="mt-1 flex items-center justify-between text-zinc-500">
        <span>{position.lots} lots</span>
        <span className="tabular-nums">
          {formatPrice(position.pair, position.openPrice)} &rarr; {formatPrice(position.pair, position.currentPrice)}
        </span>
      </div>
      <div className="mt-1.5 flex flex-wrap justify-end gap-1.5">
        {inProfit && (
          <button
            type="button"
            onClick={() => void lockProfit()}
            disabled={locking}
            title="Move the stop loss to lock in half of the current profit -- this trade can then no longer turn into a loss."
            className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-[11px] font-semibold text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-60"
          >
            {locking ? "Locking…" : "🔒 Lock profit"}
          </button>
        )}
        <button
          type="button"
          onClick={adjusting ? () => setAdjusting(false) : openAdjustPanel}
          className="rounded-md border border-white/10 bg-zinc-700/50 px-2 py-1 text-[11px] font-semibold text-zinc-300 transition hover:bg-zinc-700"
        >
          {adjusting ? "Cancel" : "Adjust"}
        </button>
        <button
          type="button"
          onClick={closeThisPosition}
          disabled={closing}
          className="rounded-md border border-white/10 bg-zinc-700/50 px-2 py-1 text-[11px] font-semibold text-zinc-300 transition hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {closing ? "Closing…" : "Close now"}
        </button>
      </div>
      {adjusting && (
        <div className="mt-1.5 flex flex-wrap items-end gap-2 rounded-md border border-white/10 bg-zinc-900/60 p-2">
          <label className="flex flex-col gap-0.5 text-[10px] text-zinc-500">
            Stop-loss
            <div className="flex items-stretch gap-1">
              <button
                type="button"
                onClick={() => setStopLossInput(nudgeValue(stopLossInput, position.currentPrice, position.pair, -1))}
                className="w-6 rounded border border-white/10 bg-zinc-700/50 text-xs font-semibold text-zinc-300 transition hover:bg-zinc-700"
              >
                &minus;
              </button>
              <input
                type="number"
                step="any"
                value={stopLossInput}
                onChange={(e) => setStopLossInput(e.target.value)}
                className="w-20 rounded border border-white/10 bg-zinc-800 px-1.5 py-1 text-xs text-zinc-100 outline-none focus:border-sky-500"
              />
              <button
                type="button"
                onClick={() => setStopLossInput(nudgeValue(stopLossInput, position.currentPrice, position.pair, 1))}
                className="w-6 rounded border border-white/10 bg-zinc-700/50 text-xs font-semibold text-zinc-300 transition hover:bg-zinc-700"
              >
                +
              </button>
            </div>
            {stopLossDollar !== null && (
              <span className={`tabular-nums ${stopLossDollar < 0 ? "text-rose-400" : "text-emerald-400"}`}>
                If hit: {stopLossDollar >= 0 ? "+" : ""}
                {stopLossDollar.toFixed(2)}
              </span>
            )}
          </label>
          <label className="flex flex-col gap-0.5 text-[10px] text-zinc-500">
            Take-profit
            <div className="flex items-stretch gap-1">
              <button
                type="button"
                onClick={() => setTakeProfitInput(nudgeValue(takeProfitInput, position.currentPrice, position.pair, -1))}
                className="w-6 rounded border border-white/10 bg-zinc-700/50 text-xs font-semibold text-zinc-300 transition hover:bg-zinc-700"
              >
                &minus;
              </button>
              <input
                type="number"
                step="any"
                value={takeProfitInput}
                onChange={(e) => setTakeProfitInput(e.target.value)}
                className="w-20 rounded border border-white/10 bg-zinc-800 px-1.5 py-1 text-xs text-zinc-100 outline-none focus:border-sky-500"
              />
              <button
                type="button"
                onClick={() => setTakeProfitInput(nudgeValue(takeProfitInput, position.currentPrice, position.pair, 1))}
                className="w-6 rounded border border-white/10 bg-zinc-700/50 text-xs font-semibold text-zinc-300 transition hover:bg-zinc-700"
              >
                +
              </button>
            </div>
            {takeProfitDollar !== null && (
              <span className={`tabular-nums ${takeProfitDollar < 0 ? "text-rose-400" : "text-emerald-400"}`}>
                If hit: {takeProfitDollar >= 0 ? "+" : ""}
                {takeProfitDollar.toFixed(2)}
              </span>
            )}
          </label>
          <button
            type="button"
            onClick={saveLevels}
            disabled={savingLevels}
            className="rounded-md bg-sky-600 px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {savingLevels ? "Saving…" : "Save"}
          </button>
        </div>
      )}
      {/* Only for a trade this app itself placed -- openedAt is undefined for a
          position opened directly on the broker outside the app (see OpenPosition's own
          doc comment), and there's no real "when" to count from for those. */}
      {position.openedAt !== undefined && (
        <div className="mt-1 flex items-center justify-between text-zinc-500">
          <span>Open for</span>
          <span className="tabular-nums">{formatDuration(position.openedAt, now)}</span>
        </div>
      )}
      {/* A real, historically-grounded read on this pair's own past trades -- never a
          timing prediction for THIS specific position (see computeDurationStats' own
          doc comment). Reassuring context on a winner (typical time-to-target), an
          explicit caution cue on a loser that's already run past the typical
          time-to-stop window. */}
      {relevantBucket?.status === "calibrated" && relevantBucket.p25Ms !== null && relevantBucket.p75Ms !== null && (
        <div className="mt-1 flex items-center justify-between text-zinc-500">
          <span>Typical {inProfit ? "time to target" : "time to stop"}</span>
          <span className="tabular-nums">{formatDurationRange(relevantBucket.p25Ms, relevantBucket.p75Ms)}</span>
        </div>
      )}
      {runningLong && (
        <div className="mt-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[11px] leading-tight text-amber-400">
          Open longer than 75% of past losses on this pair took to hit stop -- worth a manual look.
        </div>
      )}
      {risk && (
        <div className="mt-1.5 flex items-start gap-1.5 border-t border-white/5 pt-1.5">
          <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${RISK_BADGE_CLASS[risk.level]}`}>
            {RISK_BADGE_LABEL[risk.level]}
          </span>
          {risk.level !== "aligned" && (
            <div className="flex flex-col gap-0.5">
              <span className="text-[11px] leading-tight text-zinc-400">{risk.reason}</span>
              {/* Only ever set for "caution" (one opposing timeframe, a real gap to
                  measure) -- a real current distance, never a time estimate for when it'll
                  actually flip back. */}
              {risk.distancePct !== null && (
                <span className="text-[10px] text-zinc-500">Gap: {risk.distancePct.toFixed(2)}% (smaller = closer to clearing)</span>
              )}
            </div>
          )}
        </div>
      )}
      {/* A second, more precise read alongside the HTF-based badge above -- re-runs the
       * exact SMC + Signer B pipeline that originally justified this trade (see
       * positionRiskNarration.ts's assessSetupValidity), not just the broad regime/trend
       * check `risk.level` already covers. Only shown when it's actually available
       * (a position this app itself placed, with current candle history to re-check
       * against) -- never a fabricated status for one opened outside the app. */}
      {risk?.setup && risk.setup.status === "invalidated" && (
        <div className="mt-1.5 rounded-md border border-rose-800/40 bg-rose-950/20 px-2 py-1 text-[11px] leading-tight text-rose-400">
          🔴 Setup invalidated — {risk.setup.reason}
        </div>
      )}
      {risk?.setup && risk.setup.status === "weakened" && (
        <div className="mt-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[11px] leading-tight text-amber-400">
          🟡 Setup weakening — {risk.setup.reason}
        </div>
      )}
    </li>
  );
}

async function fetchPositions(): Promise<PositionsResponse> {
  const res = await fetch("/api/positions");
  return res.json();
}

// Takes no props and manages its own polling internally -- memoized so it never
// re-renders from a parent (Dashboard) cascade, only when its own polled data changes.
export const PositionsPanel = memo(function PositionsPanel() {
  const { data } = usePolledResource("positions", fetchPositions, POLL_INTERVAL_MS);
  const { data: habits } = usePolledResource<HabitsSnapshot>("habits", fetchHabits, HABITS_POLL_MS);

  // Drives the "Open for" duration below -- a real ticking clock, not just a value read
  // fresh on every poll-driven re-render (which would freeze between polls instead of
  // counting), same 1s-tick pattern TradeProposalCard.tsx's own countdown already uses.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tickId = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tickId);
  }, []);

  return (
    <section className="rounded-xl border border-white/10 bg-zinc-900 p-3.5">
      <div className="mb-2.5 flex items-center justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-400">
          Open positions {data ? `(${data.account})` : ""}
        </h2>
        <span className="text-[11px] text-zinc-500">{data ? `${data.tradesToday} trades today` : ""}</span>
      </div>
      {!data || data.positions.length === 0 ? (
        <p className="py-6 text-center text-sm text-zinc-500">No open positions.</p>
      ) : (
        <ul className="space-y-2">
          {data.positions.map((position) => (
            <PositionRow key={position.id} position={position} risk={data.risk[position.id]} showLight={habits?.tools.tradeLight !== false} now={now} />
          ))}
        </ul>
      )}
    </section>
  );
});
