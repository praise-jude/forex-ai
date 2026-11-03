import type { ExecutedTrade, Signal, SignalSource } from "./types";
import { eventBus } from "./eventBus";
import { positionStore } from "./positionStore";
import { signalStore } from "./signalStore";
import { closePosition } from "./metaApiConnection";
import { mark as markInvalidation } from "./invalidationMarker";
import { markPending, clearPending } from "./pendingInvalidationClose";
import { loadExecutionConfig } from "./executionConfig";

/**
 * Pure matching logic: which currently-open trades does this fresh signal invalidate?
 * Same pair AND timeframe (three signal engines run concurrently per pair, see
 * metaApiConnection.ts's own SIGNAL_TIMEFRAMES) and the OPPOSITE direction -- across
 * both accounts, since a live position and a demo position can both be open on the same
 * pair/timeframe independently. The caller is responsible for only ever passing a fully
 * qualified signal here (see startPositionInvalidation's own source/rangeEngineEnabled
 * gating) -- this function doesn't re-check that, since it operates purely on
 * already-filtered inputs.
 */
export function findInvalidatedTrades(
  signal: Signal,
  openTrades: ExecutedTrade[],
  sourceOfTrade: (trade: ExecutedTrade) => SignalSource | undefined = () => undefined
): ExecutedTrade[] {
  const oppositeDirection = signal.direction === "long" ? "short" : "long";
  return openTrades.filter(
    (trade) =>
      trade.status === "filled" &&
      trade.brokerPositionId !== undefined &&
      trade.pair === signal.pair &&
      trade.timeframe === signal.timeframe &&
      trade.direction === oppositeDirection &&
      // Range Engine (mean_reversion) may only close its OWN positions (2026-11-03,
      // operator report: range conflicts with SMC/Trend). A range bounce is a small,
      // short-lived counter-move inside a sideways market -- it is not evidence that a
      // trend/SMC trade's thesis is broken, so it must never early-close one. The
      // reverse still applies: a fresh SMC/Trend signal against an open range trade
      // means the range is breaking, which is exactly when that range trade should go.
      // A trade whose engine can't be resolved (signal pruned from memory) is treated
      // as NOT a range trade, so the range engine errs on the side of leaving it alone.
      (signal.source !== "mean_reversion" || sourceOfTrade(trade) === "mean_reversion")
  );
}

let started = false;

/**
 * The early-exit half of position management (see positionManager.ts for the price-
 * based break-even/trailing half). Reuses the exact same two-signers-must-agree bar as
 * entry itself -- only a fresh, fully-qualified opposite-direction Signal closes a
 * position, never a partial/ambiguous read. Deliberately excludes TradingView-sourced
 * signals (source !== "smc"), which never went through Signer B confirmation at all --
 * reusing autoExecutionListener.ts's own identical guard, for the identical reason.
 *
 * source === "mean_reversion" (rangeEngine.ts) is included too, but gated per-trade on
 * executionConfig.ts's rangeEngineEnabled for that trade's own account -- until that
 * engine is explicitly turned on for an account, its signals must not affect real
 * positions there at all, invalidation included. source === "trend_continuation"
 * (trendContinuationEngine.ts) mirrors this exact same posture, gated on
 * trendContinuationEnabled instead.
 */
export function startPositionInvalidation(): void {
  if (started) return;
  started = true;

  eventBus.subscribe((event) => {
    if (event.type !== "signal") return;
    if (event.signal.source !== "smc" && event.signal.source !== "mean_reversion" && event.signal.source !== "trend_continuation") return;

    const openTrades = positionStore.all().filter((t) => t.status === "filled");
    const invalidated = findInvalidatedTrades(event.signal, openTrades, (trade) => signalStore.get(trade.signalId)?.source);

    for (const trade of invalidated) {
      if (event.signal.source === "mean_reversion" && !loadExecutionConfig(trade.account).rangeEngineEnabled) continue;
      if (event.signal.source === "trend_continuation" && !loadExecutionConfig(trade.account).trendContinuationEnabled) continue;

      const brokerPositionId = trade.brokerPositionId;
      if (!brokerPositionId) continue;

      // Marked synchronously, before the close request even goes out -- this same
      // fired signal's own new (opposite-direction) position is about to run its
      // maxConcurrentPositions check via autoExecutionListener, an independent
      // subscriber to this same event. getOpenPositionCount reads MetaApi's live
      // broker position list, which won't reflect this close until the broker
      // actually processes it -- without this mark, the reversal's new leg could be
      // blocked by the exact slot this close is in the middle of vacating.
      markPending(brokerPositionId);

      closePosition(brokerPositionId, trade.account)
        .then((result) => {
          if (result.success) {
            // Marked only AFTER a confirmed-successful close -- a failed or raced
            // close attempt must never mislabel a later, genuinely SL/TP-triggered
            // close as an invalidation exit.
            markInvalidation(brokerPositionId);
            console.log(`[position-invalidation] closed ${trade.pair} (${brokerPositionId}, ${trade.account}) -- opposite signal fired`);
          } else {
            console.error(`[position-invalidation] close failed for ${trade.pair} (${brokerPositionId}, ${trade.account}): ${result.message}`);
          }
        })
        .catch((error: unknown) => {
          console.error(`[position-invalidation] error closing ${trade.pair} (${brokerPositionId}, ${trade.account}):`, error);
        })
        .finally(() => {
          // Cleared either way -- a failed close means the position is still
          // genuinely open and must count again; a successful one means MetaApi's
          // own terminalState will reflect it directly from here on, this mark's
          // job is done.
          clearPending(brokerPositionId);
        });
    }
  });
}
