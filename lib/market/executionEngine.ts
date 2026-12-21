import { randomUUID } from "node:crypto";
import type { AccountKey, ExecutedTrade, OpenPosition, Signal } from "./types";
import { positionStore } from "./positionStore";
import { priceStore } from "./priceStore";
import { riskState } from "./riskState";
import { checkCorrelatedExposure, checkPriceDrift, checkRiskLimits, checkSpread, isKillSwitchActive, limitEntryApplies, positionsCountedFor, type RiskBlockCode } from "./riskManager";
import { TIMEFRAME_MS } from "./timeframes";
import { BREAKOUT_SIGNAL_ID_PREFIX } from "./strategies/candidates";
import { checkExecutionPolicy, getExecutionPolicy, isWatchTierExecutable, type ExecutionPolicyBlockCode } from "./executionPolicy";
import { loadExecutionConfig } from "./executionConfig";
import { computeLotSize, confidenceAdjustedRiskPct, confluenceAdjustedMultiplier, roundToTick } from "./positionSizing";
import { equityBrake } from "./equityBrake";
import { weeklyLossPct } from "./weeklyLoss";
import { failedBreakoutBlock } from "./failedBreakout";
import { pipSize } from "./symbols";
import { breakoutRiskPct, growthLadder } from "./growthLadder";
import { entryDelayText } from "./entryDelay";
import { tradeJournal, getConfidenceCalibration, getConfluenceBreakdown, defaultCalibrationMinSamples } from "./tradeJournal";
import { deEscalationSizeMultiplier } from "./deEscalation";
import { normalizeRiskPctOverride } from "./riskOverride";
import { engineSizeMultiplier, sessionSizeMultiplier } from "./adaptiveEdge";
import {
  calculateOrderMargin,
  getAccountInformation,
  getOpenPositionIds,
  getOpenPositions,
  getSymbolSpecification,
  hasPendingLimitOrder,
  isAccountConfigured,
  placeLimitOrder,
  placeMarketOrder,
} from "./metaApiConnection";
import { sendNotification } from "./pushNotifier";
import { correlationTier } from "./rollingCorrelation";
import { recordSpreadBlock } from "./spreadBlockLog";
import { checkSpreadPips } from "./spreadGate";
import { formatPrice } from "./format";

/** The weekly loss limit (off unless its dashboard switch is on). Returns a block when this week's loss has reached the limit. */
function weeklyLossBlock(config: { maxWeeklyLossPct: number }, accountKey: AccountKey, now: number, equity: number): { status: "blocked"; code: RiskBlockCode; reason: string } | null {
  if (config.maxWeeklyLossPct <= 0) return null;
  const lossPct = weeklyLossPct(tradeJournal.all(), accountKey, now, equity);
  if (lossPct < config.maxWeeklyLossPct) return null;
  return { status: "blocked", code: "weekly_loss", reason: `weekly loss limit reached (${lossPct.toFixed(2)}% >= ${config.maxWeeklyLossPct}%) -- no new trades until Monday` };
}

export type ExecutionResult =
  | { status: "duplicate" }
  | { status: "blocked"; code: RiskBlockCode | "no_account" | "no_symbol_spec" | "watch_tier" | ExecutionPolicyBlockCode; reason: string }
  | { status: "skipped_sizing"; reason: string }
  | { status: "filled"; trade: ExecutedTrade }
  | { status: "rejected"; trade: ExecutedTrade };

/**
 * Attempts to execute a single signal against the given account: risk checks -> position
 * sizing -> order placement -> ledger recording. Safe to call more than once for the same
 * signal+account pair — every call after the first returns "duplicate" via the
 * idempotency guard below, without re-hitting the broker. Called from the manual Buy/Sell
 * confirmation route, the TradingView webhook (always "live"), and the auto-execution
 * listener for DEMO/LIVE engine mode.
 *
 * `riskPctOverride` is the dashboard proposal card's one-off "Edit Risk" control, and
 * ManualTradeWidget/OnDemandSignalWidget's own risk% field -- computeLotSize already
 * takes risk% as a plain argument, so this is most of the feature. As of 2026-09-19,
 * the raw parameter is normalized immediately below into a real "is this genuinely a
 * deliberate override" decision (compared against config.riskPerTradePct, not trusted
 * by presence/absence alone -- see that block's own doc comment) and capped to a sane
 * ceiling, before anything else in this function reads it.
 */
export function attemptExecution(signal: Signal, accountKey: AccountKey = "live", riskPctOverride?: number): Promise<ExecutionResult> {
  return runSerially(accountKey, () => attemptExecutionNow(signal, accountKey, riskPctOverride));
}

// One attempt at a time per account (2026-12-04). Four London signals landed in the same second on the demo account and
// every one of them saw "nothing open yet", so the concurrent-position cap (3) and the same-bet guard both let all four
// through: three were the same dollar bet. Run one after another, each attempt sees the one before it. A stuck broker
// call can never freeze the queue: the next attempt waits at most LOCK_WAIT_MS.
const LOCK_WAIT_MS = 45_000;
const accountQueues = new Map<AccountKey, Promise<unknown>>();
function runSerially<T>(accountKey: AccountKey, task: () => Promise<T>): Promise<T> {
  const previous = accountQueues.get(accountKey) ?? Promise.resolve();
  const turn = Promise.race([previous.catch(() => undefined), new Promise((resolve) => setTimeout(resolve, LOCK_WAIT_MS))]).then(task);
  accountQueues.set(accountKey, turn.catch(() => undefined));
  return turn;
}

/** Trades this app has sent but the broker's position list may not show yet: reserved ("pending", for up to a minute so a crashed attempt can never count forever), or filled in the last
 * 20 seconds and not yet in the open list. Counted as open by the caps so a trade placed a moment ago is never invisible. */
function unconfirmedAutomatedTrades(accountKey: AccountKey, now: number): ExecutedTrade[] {
  const openIds = new Set(getOpenPositionIds(accountKey));
  return positionStore
    .all()
    .filter(
      (t) =>
        t.account === accountKey &&
        !t.signalId.startsWith("manual-") &&
        ((t.status === "pending" && now - t.attemptedAt < 60_000) || (t.status === "filled" && t.filledAt !== undefined && now - t.filledAt < 20_000)) &&
        !(t.brokerPositionId && openIds.has(t.brokerPositionId))
    );
}

async function attemptExecutionNow(signal: Signal, accountKey: AccountKey, riskPctOverride?: number): Promise<ExecutionResult> {
  // Primary idempotency guard. Must run synchronously, before the first `await` in
  // this function, so it's race-free against a duplicate click (or two browser tabs)
  // arriving while an earlier attempt for the same signal is still in flight.
  if (positionStore.hasExecuted(signal.id, accountKey)) return { status: "duplicate" };

  // Watch-tier signals are shown on the dashboard for information only — they never
  // cleared the buy/strong_buy confidence bar, so there's deliberately no button for
  // them client-side. This is the server-side backstop in case that's ever bypassed --
  // except the top of the watch band the operator opted into via EXEC_MIN_CONFIDENCE
  // (see executionPolicy.ts's watchMinConfidence for the backtest behind it).
  if (signal.tier === "watch" && !isWatchTierExecutable(signal, getExecutionPolicy())) {
    return { status: "blocked", code: "watch_tier", reason: `watch-tier signal (${signal.confidence}%) is below the ${getExecutionPolicy().watchMinConfidence}% execution floor` };
  }

  const config = loadExecutionConfig(accountKey);
  const manualOverride = config.unrestrictedManualTrading && signal.source === "manual";

  // See riskOverride.ts's own module doc comment for the full reasoning: only a value
  // that genuinely differs from the account's configured default counts as a deliberate
  // override (restoring real de-escalation/adaptive-sizing protection for the common
  // case where a client always sends the pre-filled default), and any genuine override
  // is capped to a sane ceiling rather than unbounded.
  const normalizedOverride = normalizeRiskPctOverride(riskPctOverride, config.riskPerTradePct);
  if (normalizedOverride.wasCapped) {
    console.log(`[execution] risk override for ${signal.pair} ${signal.id} (${accountKey}) capped to ${normalizedOverride.value}%`);
  }
  riskPctOverride = normalizedOverride.value;

  // Checked unconditionally, even under manualOverride -- every other check below can be
  // relaxed by UNRESTRICTED_MANUAL_TRADING (an operator's explicit "let my own reviewed
  // clicks through the account-level circuit breakers" request), but the kill switch is
  // the operator's own physical "STOP LIVE" tap. That button's copy makes an unqualified
  // promise: no new orders. A manual trade still slipping through while it reads
  // "active" would silently break that promise for the one control an operator reaches
  // for specifically to guarantee nothing fires, regardless of source.
  if (isKillSwitchActive(config.killSwitchFile)) {
    console.log(`[execution] skip ${signal.pair} ${signal.id} (${accountKey}): kill switch is active`);
    return { status: "blocked", code: "kill_switch", reason: "kill switch is active" };
  }

  // Operator-configured selectivity floor, on top of the signal's own already-computed
  // tier/riskReward -- never changes how a signal was scored or how its TP was picked
  // (see executionPolicy.ts). Exempts TradingView-sourced signals internally. Calibration
  // is only computed when the policy's own calibratedGateEnabled toggle is on -- same
  // "cheap but skip it for accounts that never opted in" posture as the sizing-side
  // calibration read further below.
  const policy = getExecutionPolicy();
  const policyCalibration = policy.calibratedGateEnabled
    ? getConfidenceCalibration(tradeJournal.live(), defaultCalibrationMinSamples())
    : undefined;
  const policyCheck = checkExecutionPolicy(signal, policy, policyCalibration);
  if (!manualOverride && !policyCheck.allowed) {
    return { status: "blocked", code: policyCheck.code, reason: policyCheck.reason };
  }

  const now = Date.now();

  const account = getAccountInformation(accountKey);
  if (!account) {
    const reason =
      accountKey === "demo" && !isAccountConfigured("demo")
        ? "demo account is not configured (missing METAAPI_DEMO_TOKEN/METAAPI_DEMO_ACCOUNT_ID)"
        : "no account information available yet";
    console.error(`[execution] skip ${signal.pair} ${signal.id} (${accountKey}): ${reason}`);
    return { status: "blocked", code: "no_account", reason };
  }

  const dayState = riskState.current(now, account.equity, accountKey);
  if (!manualOverride) {
    const riskCheck = checkRiskLimits({
      killSwitchActive: isKillSwitchActive(config.killSwitchFile),
      haltedForToday: dayState.haltedForToday,
      now,
      cooldownUntil: dayState.cooldownUntil,
      openPositionCount: positionsCountedFor(signal, getOpenPositionIds(accountKey), positionStore.all(), accountKey) + unconfirmedAutomatedTrades(accountKey, now).length,
      maxConcurrentPositions: config.maxConcurrentPositions,
      tradesOpenedToday: dayState.tradesOpenedToday,
      maxTradesPerDay: config.maxTradesPerDay,
      startOfDayEquity: dayState.startOfDayEquity,
      currentEquity: account.equity,
      maxDailyLossPct: config.maxDailyLossPct,
    });

    const weeklyBlock = riskCheck.allowed ? weeklyLossBlock(config, accountKey, now, account.equity) : null;
    if (weeklyBlock) {
      console.log(`[execution] skip ${signal.pair} ${signal.id} (${accountKey}): ${weeklyBlock.reason}`);
      return weeklyBlock;
    }
    if (!riskCheck.allowed) {
      console.log(`[execution] skip ${signal.pair} ${signal.id} (${accountKey}): ${riskCheck.reason}`);
      if (riskCheck.code === "daily_loss") {
        // Real, confirmed gap (2026-09-12): a daily_loss trip was recorded in
        // autoExecutionActivity's trail (BTC/USD, mean_reversion) but neither the
        // persisted halt nor the "Autopilot locked" alert showed up afterward -- the
        // operator never got notified, and riskDailyState's own row showed no evidence a
        // halt ever tripped (pausedAt stayed null). Root cause not yet found by reading
        // the code alone (this branch looks correct); this logging exists so the NEXT
        // occurrence leaves a real trail instead of another unexplained gap. Deliberately
        // verbose -- this is the account's real financial safety net, worth the noise.
        console.log(
          `[risk] daily_loss trip: ${signal.pair} ${signal.id} (${accountKey}) equity=${account.equity} startOfDayEquity=${dayState.startOfDayEquity} maxDailyLossPct=${config.maxDailyLossPct} haltedForToday(before)=${dayState.haltedForToday}`
        );
        riskState.setHaltedForToday(now, account.equity, accountKey);
        console.log(`[risk] daily_loss trip: haltedForToday(after)=${riskState.current(now, account.equity, accountKey).haltedForToday}`);
        // Mirrors metaApiConnection.ts's own daily-loss halt trip -- this one fires when the
        // threshold is first crossed on a manual/voice execution attempt rather than a
        // closing-deal event, but the operator needs the same alert either way.
        const haltNotification = {
          category: "risk_alert" as const,
          title: "JUDE AI — Autopilot locked",
          body: `Daily loss limit (${config.maxDailyLossPct}%) reached on ${accountKey}. No new trades until the next trading day.`,
        };
        void sendNotification(haltNotification).catch((error: unknown) =>
          console.error(`[risk] failed to send daily_loss halt notification for ${accountKey}:`, error)
        );
      }
      return { status: "blocked", code: riskCheck.code, reason: riskCheck.reason };
    }
  }

  // Same shape checkRiskLimits' own maxConcurrentPositions check has (a raw count vs a
  // configured cap), just per-correlation-group instead of whole-account -- see
  // pairCorrelation.ts. Separate from checkRiskLimits since it needs per-position
  // pair+direction, not just a count.
  // Breakout trades skip the cap by default (operator's choice, last made 2026-11-11 after it
  // held back two same-dollar London signals) -- see executionConfig.ts's
  // breakoutCorrelationCapEnabled for the backtest. BREAKOUT_CORRELATION_CAP_ENABLED=true
  // turns it on.
  const breakoutUncapped = signal.id.startsWith(BREAKOUT_SIGNAL_ID_PREFIX) && !config.breakoutCorrelationCapEnabled;
  const correlationCheck =
    manualOverride || breakoutUncapped
    ? { allowed: true as const, sizeMultiplier: 1, tier: "none" as const, reason: null }
    : checkCorrelatedExposure({
        pair: signal.pair,
        direction: signal.direction,
        openPositions: [
          ...getOpenPositions(accountKey),
          ...unconfirmedAutomatedTrades(accountKey, now).map(
            (t): OpenPosition => ({ id: t.brokerPositionId ?? t.id, pair: t.pair, direction: t.direction, lots: t.requestedLots, openPrice: t.requestedEntry, currentPrice: t.requestedEntry, profit: 0 })
          ),
        ],
        maxCorrelatedPositions: config.maxCorrelatedPositions,
        blockTier: signal.id.startsWith(BREAKOUT_SIGNAL_ID_PREFIX) && config.breakoutSameBetStrict ? "strong" : "extreme",
      });
  if (!correlationCheck.allowed) {
    console.log(`[execution] skip ${signal.pair} ${signal.id} (${accountKey}): ${correlationCheck.reason}`);
    return { status: "blocked", code: correlationCheck.code, reason: correlationCheck.reason };
  }
  if (correlationCheck.reason) {
    console.log(`[execution] ${signal.pair} ${signal.id} (${accountKey}): ${correlationCheck.reason}`);
  }

  // One open autopilot trade per pair (operator request 2026-11-10, after holding yesterday's
  // AUD/USD long beside today's short). The operator's own trades don't count.
  if (config.breakoutOneOpenPerPair && !manualOverride && !signal.id.startsWith("manual-")) {
    const ownOpen = getOpenPositions(accountKey).find((position) => {
      const ownerSignalId = position.pair === signal.pair ? positionStore.signalIdForBrokerPosition(position.id) : undefined;
      return ownerSignalId !== undefined && !ownerSignalId.startsWith("manual-");
    });
    const justSent = unconfirmedAutomatedTrades(accountKey, now).find((t) => t.pair === signal.pair);
    const ownDirection = ownOpen?.direction ?? justSent?.direction;
    if (ownDirection) {
      const reason = `an autopilot ${ownDirection} on ${signal.pair} is still open`;
      console.log(`[execution] skip ${signal.pair} ${signal.id} (${accountKey}): ${reason}`);
      return { status: "blocked", code: "pair_already_open", reason };
    }
  }

  if (!manualOverride && !signal.id.startsWith("manual-")) {
    const failed = failedBreakoutBlock(tradeJournal.all(), accountKey, signal.pair, now, config.failedBreakoutCooldownMin);
    if (failed) {
      console.log(`[execution] skip ${signal.pair} ${signal.id} (${accountKey}): ${failed}`);
      return { status: "blocked", code: "failed_breakout", reason: failed };
    }
  }

  // Applies to every execution path (button and voice alike), not just voice -- but
  // matters most there, since a spoken confirmation round trip leaves more time for the
  // price to drift from the signal's entry than an immediate button click does.
  const currentPrice = priceStore.get(signal.pair);
  const priceDriftCheck = checkPriceDrift({
    direction: signal.direction,
    entry: signal.entry,
    stopLoss: signal.stopLoss,
    currentBid: currentPrice?.bid,
    currentAsk: currentPrice?.ask,
    // A breakout enters at the bar close with the spread charged as a cost (the backtest); the spread
    // must not also be counted as "drift" -- see PriceDriftInput.netOfSpread.
    netOfSpread: signal.id.startsWith(BREAKOUT_SIGNAL_ID_PREFIX),
    toleranceFraction: config.maxPriceDriftFractionOfStop,
  });
  // Limit entry (operator request 2026-11-03): an SMC entry is the zone's own level, and by
  // the bar close price has usually run past it -- 15 of 28 autopilot attempts in a week
  // died here. When it ran past on the side a limit can wait from, place a limit order at
  // the entry instead; it fills only if price comes back, so the trade keeps its planned
  // stop and target. Manual trades and a price that moved toward the stop still block.
  const referencePrice = signal.direction === "long" ? currentPrice?.ask : currentPrice?.bid;
  const useLimitEntry =
    !priceDriftCheck.allowed &&
    config.limitEntryEnabled &&
    signal.source !== "manual" &&
    referencePrice !== undefined &&
    limitEntryApplies(signal.direction, signal.entry, referencePrice);
  if (!priceDriftCheck.allowed && !useLimitEntry) {
    console.log(`[execution] skip ${signal.pair} ${signal.id} (${accountKey}): ${priceDriftCheck.reason}`);
    return { status: "blocked", code: priceDriftCheck.code, reason: priceDriftCheck.reason };
  }
  if (useLimitEntry && hasPendingLimitOrder(signal.pair, signal.direction, accountKey)) {
    const reason = `a ${signal.direction} limit order is already waiting on ${signal.pair}`;
    console.log(`[execution] skip ${signal.pair} ${signal.id} (${accountKey}): ${reason}`);
    return { status: "blocked", code: "limit_order_waiting", reason };
  }

  // Same currentPrice already fetched above for the drift check -- a wide spread most
  // often shows up exactly around the same news-spike/market-open/gap conditions drift
  // does, but is a genuinely different failure mode (execution cost, not stale data).
  const spreadCheck = checkSpread({
    entry: signal.entry,
    stopLoss: signal.stopLoss,
    currentBid: currentPrice?.bid,
    currentAsk: currentPrice?.ask,
    maxSpreadFractionOfStop: config.maxSpreadFractionOfStop,
  });
  if (!spreadCheck.allowed) {
    console.log(`[execution] skip ${signal.pair} ${signal.id} (${accountKey}): ${spreadCheck.reason}`);
    recordSpreadBlock({
      account: accountKey,
      pair: signal.pair,
      direction: signal.direction,
      tier: signal.tier,
      confidence: signal.confidence,
      spread: (currentPrice?.ask ?? 0) - (currentPrice?.bid ?? 0),
      stopDistance: Math.abs(signal.entry - signal.stopLoss),
      maxSpreadFractionOfStop: config.maxSpreadFractionOfStop,
    });
    return { status: "blocked", code: spreadCheck.code, reason: spreadCheck.reason };
  }
  // Absolute per-pair ceiling (spreadGate.ts), when switched on: catches a spread several times normal that a wide
  // breakout stop would let through the fraction-of-stop check above.
  const pipsCheck = config.spreadGateEnabled ? checkSpreadPips({ pair: signal.pair, bid: currentPrice?.bid, ask: currentPrice?.ask, pip: pipSize(signal.pair) }) : { allowed: true as const };
  if (!pipsCheck.allowed) {
    console.log(`[execution] skip ${signal.pair} ${signal.id} (${accountKey}): ${pipsCheck.reason}`);
    return { status: "blocked", code: pipsCheck.code, reason: pipsCheck.reason };
  }

  const spec = getSymbolSpecification(signal.pair, accountKey);
  if (!spec) {
    console.error(`[execution] skip ${signal.pair} ${signal.id} (${accountKey}): no symbol specification available yet`);
    return { status: "blocked", code: "no_symbol_spec", reason: "no symbol specification available yet" };
  }

  // An explicit per-trade override (the Trade Proposal card's "Edit Risk" field) is a
  // human decision for this one trade specifically -- never further scaled by tier or
  // correlation, same way it already bypasses config.riskPerTradePct entirely. Only the
  // configured base % goes through confidence sizing and correlation-aware sizing (see
  // positionSizing.ts's own doc comment and checkCorrelatedExposure above).
  //
  // Calibration/breakdown are only computed when their own sizing toggle is actually
  // enabled -- a cheap, synchronous read over the in-memory journal either way, but no
  // reason to do it on every execution attempt for accounts that never opted in.
  const calibration = config.confidenceSizingEnabled ? getConfidenceCalibration(tradeJournal.live(), defaultCalibrationMinSamples()) : undefined;
  const confluenceBreakdown = config.confluenceSizingEnabled ? getConfluenceBreakdown(tradeJournal.live()) : undefined;

  // Graduated de-escalation + adaptive engine/session sizing. All three are size-only
  // levers that can only ever SHRINK a position (multiplier <= 1), never grow one, and
  // never apply to an explicit per-trade "Edit Risk" override (a human decision) or to a
  // manual-override trade (already exempted from the account-level gates above). Each is
  // computed only when its own toggle is on -- the journal read is cheap but pointless
  // for accounts that never opted in. See deEscalation.ts / adaptiveEdge.ts.
  const journalEntries = config.deEscalationEnabled || config.adaptiveEngineSizingEnabled || config.sessionEdgeSizingEnabled ? tradeJournal.live() : [];
  const deEscalation =
    config.deEscalationEnabled && !manualOverride && riskPctOverride === undefined
      ? deEscalationSizeMultiplier({
          startOfDayEquity: dayState.startOfDayEquity,
          currentEquity: account.equity,
          maxDailyLossPct: config.maxDailyLossPct,
          deEscalationFraction: config.deEscalationFraction,
          deEscalationSizeMultiplier: config.deEscalationSizeMultiplier,
        })
      : { active: false as const, sizeMultiplier: 1 as const };
  const engineEdge =
    config.adaptiveEngineSizingEnabled && !manualOverride && riskPctOverride === undefined
      ? engineSizeMultiplier(journalEntries, signal.source, { minSamples: config.edgeMinSamples })
      : { sizeMultiplier: 1 };
  const sessionEdge =
    config.sessionEdgeSizingEnabled && !manualOverride && riskPctOverride === undefined
      ? sessionSizeMultiplier(journalEntries, signal.session, { minSamples: config.edgeMinSamples })
      : { sizeMultiplier: 1 };
  if (deEscalation.active) {
    console.log(`[execution] de-escalation active (${deEscalation.drawdownPct.toFixed(2)}% >= ${deEscalation.thresholdPct.toFixed(2)}%): size x${deEscalation.sizeMultiplier}`);
  }
  if (engineEdge.sizeMultiplier < 1 && "reason" in engineEdge) {
    console.log(`[execution] adaptive engine sizing: ${engineEdge.reason}`);
  }
  if (sessionEdge.sizeMultiplier < 1 && "reason" in sessionEdge) {
    console.log(`[execution] session edge sizing: ${sessionEdge.reason}`);
  }

  // A breakout trade is sized at the plain configured risk, as the honest backtest was
  // (2026-11-04: on its first morning a London GBP/USD signal was shrunk below the broker
  // minimum by journal-driven sizing learned from old manual trades, then skipped) -- times
  // only the correlation cap's own size-down, which the 2026-11-10 backtest applied too.
  const plainSizing = signal.id.startsWith(BREAKOUT_SIGNAL_ID_PREFIX);
  // The Tokyo breakout trades at its own, smaller risk (executionConfig.ts's tokyoRiskPerTradePct).
  const tokyo = signal.source === "tokyo_breakout";
  // The growth ladder (growthLadder.ts), when the operator switched it on: a London breakout's base
  // risk may climb a rung while the live London trades keep proving the edge, and falls straight back
  // to the base after a 4R drawdown. Live London only -- never Tokyo, a manual trade, or an explicit
  // risk override -- and capped by GROWTH_LADDER_MAX_RISK_PCT. Off unless the dashboard turned it on.
  const ladder =
    plainSizing && !tokyo && riskPctOverride === undefined && config.growthLadderEnabled
      ? growthLadder(tradeJournal.all(), config.riskPerTradePct, config.growthLadderMaxRiskPct, accountKey)
      : null;
  if (ladder && ladder.level > 0) {
    console.log(`[execution] growth ladder level ${ladder.level}: ${config.riskPerTradePct}% -> ${ladder.riskPct}% (${ladder.reason})`);
  }
  // Equity-curve brake (equityBrake.ts), when switched on: breakout risk halves while the live London trades sit 4R
  // below their best and returns to full once they recover. Only ever shrinks; never for an explicit override.
  const brake = plainSizing && riskPctOverride === undefined && config.equityBrakeEnabled ? equityBrake(tradeJournal.all(), accountKey) : null;
  if (brake?.active) console.log(`[execution] equity brake: ${brake.reason}`);
  const riskPct =
    riskPctOverride !== undefined && Number.isFinite(riskPctOverride) && riskPctOverride > 0
      ? riskPctOverride
      : plainSizing
        ? breakoutRiskPct({ tokyo, baseRiskPct: config.riskPerTradePct, tokyoRiskPct: config.tokyoRiskPerTradePct, ladder, correlationMultiplier: correlationCheck.sizeMultiplier }) * (brake?.multiplier ?? 1)
        : confidenceAdjustedRiskPct(config.riskPerTradePct, signal.tier, config, calibration) *
        correlationCheck.sizeMultiplier *
        confluenceAdjustedMultiplier(signal.confluences, config, confluenceBreakdown) *
        deEscalation.sizeMultiplier *
        engineEdge.sizeMultiplier *
        sessionEdge.sizeMultiplier;
  // See positionSizing.ts's own doc comment on floorToBrokerMinimum -- only ever true for
  // a "manual" signal (the operator's own hand-built trade, reviewed and clicked by them
  // directly), never for an SMC/range/TradingView signal firing on its own. Confirmed real
  // user request: a small live account balance was silently skipping every manual trade
  // (computed lots always below the broker minimum at the configured risk %), and the
  // operator explicitly wants to be able to trade with whatever balance they currently
  // have rather than be blocked outright.
  //
  // But that intent is about the *configured* risk being too small for the account size --
  // it never means "flooring should override a deliberate safety shrink." de-escalation and
  // adaptive engine/session sizing above can only ever shrink riskPct (see their own comment),
  // and if any of them are currently active, a manual trade's lots landing below the broker
  // minimum means the safety system decided to trade less, not that the account is too small
  // -- flooring it back up here would silently trade at (or above) full unshrunk risk exactly
  // when those systems said not to.
  const manualSizingUnshrunk = deEscalation.sizeMultiplier === 1 && engineEdge.sizeMultiplier === 1 && sessionEdge.sizeMultiplier === 1;
  // Autopilot counterpart of the manual floor above: same "never undo a safety shrink"
  // rule (only when de-escalation/adaptive sizing are inactive and no explicit override),
  // but bounded by config.autopilotMinLotMaxRiskPct instead of unbounded.
  // Never rounds a correlation size-down back up to the broker minimum either.
  const autopilotMinLotCap =
    signal.source !== "manual" &&
    (plainSizing ? correlationCheck.sizeMultiplier === 1 : manualSizingUnshrunk) &&
    riskPctOverride === undefined &&
    config.autopilotMinLotMaxRiskPct > 0
      ? // A Tokyo trade's round-up to the broker minimum stays within twice its own small risk.
        tokyo
        ? Math.min(config.autopilotMinLotMaxRiskPct, 2 * config.tokyoRiskPerTradePct)
        : config.autopilotMinLotMaxRiskPct
      : undefined;
  const sizing = computeLotSize(signal, account.equity, riskPct, spec, undefined, signal.source === "manual" && manualSizingUnshrunk, autopilotMinLotCap);
  if (!("skipped" in sizing) && autopilotMinLotCap !== undefined) {
    console.log(`[execution] ${signal.pair} ${signal.id} (${accountKey}): sized ${sizing.lots} lots (min-lot round-up allowed up to ${autopilotMinLotCap}% risk)`);
  }
  // A breakout the correlation cap shrank below the broker minimum is the cap at work, not a
  // sizing problem -- said plainly, naming the open trade it duplicates (2026-11-11: a bare
  // "below the minimum lot" read as "trades are not firing").
  if ("skipped" in sizing && plainSizing && correlationCheck.sizeMultiplier < 1) {
    const twin = getOpenPositions(accountKey).find((p) => correlationTier(signal.pair, signal.direction, p.pair, p.direction) === correlationCheck.tier);
    const reason = `same bet as the open ${twin ? `${twin.pair} ${twin.direction}` : "trade"} -- the correlation cap allows only one at full size, so this one was skipped`;
    console.log(`[execution] skip ${signal.pair} ${signal.id} (${accountKey}): ${reason}`);
    return { status: "blocked", code: "correlated_exposure", reason };
  }
  if ("skipped" in sizing) {
    console.log(`[execution] skip ${signal.pair} ${signal.id} (${accountKey}): ${sizing.reason}`);
    return { status: "skipped_sizing", reason: sizing.reason };
  }

  // The broker rejects a market order outright ("Invalid stops"/"Validation failed") if
  // entry/stopLoss/takeProfit don't land on a real multiple of the symbol's own tick size
  // -- a signal's ATR-derived prices carry whatever binary-floating-point precision the
  // arithmetic happened to produce, which on a wider-tick instrument (XAU/USD, BTC/USD)
  // essentially never lands exactly on a valid tick by chance. Rounded here, once, right
  // before both the journal record and the broker call, so what gets logged always
  // matches what was actually sent -- never rounded at signal-construction time, so the
  // dashboard still shows the engine's true computed level.
  const entry = roundToTick(signal.entry, spec.point);
  const stopLoss = roundToTick(signal.stopLoss, spec.point);
  const takeProfit = roundToTick(signal.takeProfit, spec.point);

  // Reserve the signal id before the broker call — everything above this point is
  // read-only and safe to repeat, but from here on a duplicate call must not re-fire.
  const record = positionStore.recordAttempt({
    id: randomUUID(),
    signalId: signal.id,
    account: accountKey,
    pair: signal.pair,
    timeframe: signal.timeframe,
    direction: signal.direction,
    requestedLots: sizing.lots,
    requestedEntry: entry,
    stopLoss,
    takeProfit,
    takeProfit2: signal.takeProfit2,
    riskPct,
    attemptedAt: now,
  });

  const limitExpiresAt = new Date(now + config.limitEntryBars * TIMEFRAME_MS[signal.timeframe]);
  const result = useLimitEntry
    ? await placeLimitOrder(signal.pair, signal.direction, sizing.lots, entry, stopLoss, takeProfit, limitExpiresAt, accountKey)
    : await placeMarketOrder(signal.pair, signal.direction, sizing.lots, stopLoss, takeProfit, entry, accountKey);

  if (!result.success) {
    positionStore.markRejected(signal.id, result.message, accountKey);
    console.error(`[execution] rejected ${signal.pair} ${signal.id} (${accountKey}): ${result.message}`, {
      numericCode: result.numericCode,
      stringCode: result.stringCode,
      lots: sizing.lots,
    });
    void sendNotification({
      category: "order_rejected",
      title: `JUDE AI — Order rejected: ${signal.pair}`,
      body: result.message,
      data: { signalId: signal.id, pair: signal.pair, account: accountKey },
    });
    return { status: "rejected", trade: { ...record, status: "rejected", rejectReason: result.message } };
  }

  const filledAt = Date.now();
  positionStore.markFilled(
    signal.id,
    {
      filledEntry: result.filledEntry,
      brokerPositionId: result.brokerPositionId,
      brokerOrderId: result.brokerOrderId,
      filledAt,
    },
    accountKey
  );
  riskState.recordTradeOpened(now, account.equity, accountKey);
  const delayText = entryDelayText(signal.barClosedAt, filledAt);
  console.log(
    `[execution] filled ${signal.direction} ${sizing.lots} lots ${signal.pair} @ ${result.filledEntry} (signal ${signal.id}, ${accountKey}, tier ${signal.tier}, risked ${riskPct.toFixed(3)}%)${delayText ? ` -- ${delayText}` : ""}`
  );
  void sendNotification({
    category: "trade_opened",
    title: useLimitEntry ? `JUDE AI — Limit order placed: ${signal.pair}` : `JUDE AI — Position opened: ${signal.pair}`,
    body: useLimitEntry
      ? `${signal.direction === "long" ? "BUY" : "SELL"} ${sizing.lots} lots fills at ${formatPrice(signal.pair, entry)} if price comes back, or cancels by ${limitExpiresAt.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" })} (${accountKey})`
      : `${signal.direction === "long" ? "LONG" : "SHORT"} ${sizing.lots} lots @ ${formatPrice(signal.pair, result.filledEntry)} (${accountKey})${delayText ? ` · ${delayText}` : ""}`,
    data: { signalId: signal.id, pair: signal.pair, account: accountKey },
  });
  return {
    status: "filled",
    trade: {
      ...record,
      status: "filled",
      filledEntry: result.filledEntry,
      brokerPositionId: result.brokerPositionId,
      brokerOrderId: result.brokerOrderId,
      filledAt,
    },
  };
}

export type DryRunResult =
  | { status: "blocked"; code: RiskBlockCode | "no_account" | "no_symbol_spec" | "watch_tier" | ExecutionPolicyBlockCode; reason: string }
  | { status: "skipped_sizing"; reason: string }
  | { status: "dry_run_ok"; lots: number; entry: number; stopLoss: number; takeProfit: number; marginRequired: number | null; freeMargin: number }
  | { status: "dry_run_failed"; reason: string };

/**
 * Proves the real pipeline works -- every real gate a genuine signal would face (kill
 * switch, execution policy, daily risk limits, correlated exposure, price drift, spread,
 * position sizing) -- WITHOUT ever placing an order. The one and only difference from
 * attemptExecution: the final step calls calculateOrderMargin (a pure, read-only broker
 * RPC that MetaApi documents as never touching the account's positions or balance)
 * instead of placeMarketOrder. Never touches positionStore (no attempt/fill recorded),
 * never calls riskState.recordTradeOpened, never sends a trade_opened notification --
 * there is genuinely no real trade anywhere in this function.
 *
 * Deliberately NOT refactored to share code with attemptExecution despite the real
 * duplication -- keeping every line that could ever call placeMarketOrder physically
 * confined to that one function, with nothing here that could accidentally end up on the
 * same call path, is a real safety property worth the repetition (operator request,
 * 2026-09-09: "signer can actually fire without money just to check if it work" -- this
 * is that check, safe to run against LIVE with zero funds at risk).
 *
 * Skips confidence/de-escalation/adaptive sizing (deEscalation.ts/adaptiveEdge.ts) and
 * manualOverride entirely -- this is a diagnostic for a synthetic test signal, not a real
 * trade, so the plain configured riskPerTradePct is enough to prove sizing math works.
 */
export async function attemptDryRun(signal: Signal, accountKey: AccountKey = "live"): Promise<DryRunResult> {
  if (signal.tier === "watch") {
    return { status: "blocked", code: "watch_tier", reason: "watch-tier signals are informational only and cannot be executed" };
  }

  const config = loadExecutionConfig(accountKey);

  if (isKillSwitchActive(config.killSwitchFile)) {
    return { status: "blocked", code: "kill_switch", reason: "kill switch is active" };
  }

  const policyCheck = checkExecutionPolicy(signal, getExecutionPolicy());
  if (!policyCheck.allowed) {
    return { status: "blocked", code: policyCheck.code, reason: policyCheck.reason };
  }

  const now = Date.now();
  const account = getAccountInformation(accountKey);
  if (!account) {
    const reason =
      accountKey === "demo" && !isAccountConfigured("demo")
        ? "demo account is not configured (missing METAAPI_DEMO_TOKEN/METAAPI_DEMO_ACCOUNT_ID)"
        : "no account information available yet";
    return { status: "blocked", code: "no_account", reason };
  }

  const dayState = riskState.current(now, account.equity, accountKey);
  const riskCheck = checkRiskLimits({
    killSwitchActive: isKillSwitchActive(config.killSwitchFile),
    haltedForToday: dayState.haltedForToday,
    now,
    cooldownUntil: dayState.cooldownUntil,
    openPositionCount: positionsCountedFor(signal, getOpenPositionIds(accountKey), positionStore.all(), accountKey),
    maxConcurrentPositions: config.maxConcurrentPositions,
    tradesOpenedToday: dayState.tradesOpenedToday,
    maxTradesPerDay: config.maxTradesPerDay,
    startOfDayEquity: dayState.startOfDayEquity,
    currentEquity: account.equity,
    maxDailyLossPct: config.maxDailyLossPct,
  });
  if (!riskCheck.allowed) {
    return { status: "blocked", code: riskCheck.code, reason: riskCheck.reason };
  }
  const weeklyBlock = weeklyLossBlock(config, accountKey, now, account.equity);
  if (weeklyBlock) return weeklyBlock;

  const correlationCheck = checkCorrelatedExposure({
    pair: signal.pair,
    direction: signal.direction,
    openPositions: getOpenPositions(accountKey),
    maxCorrelatedPositions: config.maxCorrelatedPositions,
  });
  if (!correlationCheck.allowed) {
    return { status: "blocked", code: correlationCheck.code, reason: correlationCheck.reason };
  }

  const currentPrice = priceStore.get(signal.pair);
  const priceDriftCheck = checkPriceDrift({
    direction: signal.direction,
    entry: signal.entry,
    stopLoss: signal.stopLoss,
    currentBid: currentPrice?.bid,
    currentAsk: currentPrice?.ask,
  });
  if (!priceDriftCheck.allowed) {
    return { status: "blocked", code: priceDriftCheck.code, reason: priceDriftCheck.reason };
  }

  const spreadCheck = checkSpread({
    entry: signal.entry,
    stopLoss: signal.stopLoss,
    currentBid: currentPrice?.bid,
    currentAsk: currentPrice?.ask,
    maxSpreadFractionOfStop: config.maxSpreadFractionOfStop,
  });
  if (!spreadCheck.allowed) {
    return { status: "blocked", code: spreadCheck.code, reason: spreadCheck.reason };
  }

  const spec = getSymbolSpecification(signal.pair, accountKey);
  if (!spec) {
    return { status: "blocked", code: "no_symbol_spec", reason: "no symbol specification available yet" };
  }

  const riskPct = confidenceAdjustedRiskPct(config.riskPerTradePct, signal.tier, config) * correlationCheck.sizeMultiplier;
  const sizing = computeLotSize(signal, account.equity, riskPct, spec);
  if ("skipped" in sizing) {
    return { status: "skipped_sizing", reason: sizing.reason };
  }

  const entry = roundToTick(signal.entry, spec.point);
  const stopLoss = roundToTick(signal.stopLoss, spec.point);
  const takeProfit = roundToTick(signal.takeProfit, spec.point);

  const margin = await calculateOrderMargin(signal.pair, signal.direction, sizing.lots, entry, accountKey);
  if (!margin.success) {
    return { status: "dry_run_failed", reason: margin.message };
  }

  return { status: "dry_run_ok", lots: sizing.lots, entry, stopLoss, takeProfit, marginRequired: margin.marginRequired, freeMargin: account.freeMargin };
}
