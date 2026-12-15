import type { AccountKey, ExecutedTrade, OpenPosition, Pair, Signal, Timeframe } from "./types";
import { isAutoExecutionEligible } from "./types";
import { eventBus } from "./eventBus";
import { attemptExecution } from "./executionEngine";
import { autoExecutionAccount, getEngineMode } from "./engineMode";
import { getAccountInformation, getOpenPositions, isAccountConfigured } from "./metaApiConnection";
import { isDemoShadowEnabled, shouldShadowToDemo } from "./demoShadowSetting";
import { copySignalToLiveMembers, copySignalToMembers } from "../members/pilotCopier";
import { shouldCopyToLiveMembers, shouldCopyToMembers } from "../members/pilotModel";
import { applyLondonStop } from "./londonStop";
import { entryDelayText } from "./entryDelay";
import { requiresAcknowledgement, riskState } from "./riskState";
import { loadExecutionConfig } from "./executionConfig";
import { positionStore } from "./positionStore";
import { isAutopilotLocked } from "./autopilotLock";
import { sendNotification } from "./pushNotifier";
import { recordAttempt, recordHiddenAttempt, recordSignalSeen } from "./autoExecutionActivity";
import { isFromDisabledEngine, isDemoOnlyEngine } from "./signalVisibility";
import { noteAutopilotOutcome } from "./autopilotStreakMonitor";
import { recordBlockedOutcome, SKIPPED_SIZING_CODE } from "./blockedOutcomeStore";

let started = false;

// A real, confirmed gap (2026-09-08): attemptExecution was only ever called once here --
// if it threw due to a genuinely transient broker-connection blip (the exact "not
// connected to broker yet" condition observed recurring and self-resolving within
// seconds/minutes many times the same night), the signal was simply lost as far as
// auto-execution is concerned, with nothing beyond a server-side console.error --  no
// notification, no retry, no second chance once the connection recovered moments later.
// A qualifying GBP/USD signal fired during exactly one of these blips and needed a
// manual click instead. Bounded and short (a few seconds total, not minutes) since a
// signal's own entry price goes stale quickly -- but safe to retry at all specifically
// because attemptExecution's own idempotency guard (positionStore.hasExecuted) and its
// existing price-drift/spread re-checks mean a retry either succeeds cleanly, returns
// "duplicate" harmlessly if the first attempt actually landed despite throwing, or
// correctly blocks via the same real-time checks a manual execution already goes
// through -- never a blind resend of a now-stale order.
const MAX_EXECUTION_RETRIES = 2;
const EXECUTION_RETRY_DELAY_MS = 4000;

export function isTransientConnectionError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /not connected to broker yet|ECONNRESET|ETIMEDOUT|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|socket hang up/i.test(message);
}

// A second, separate gap (found 2026-11-18, Nov 10 and Nov 16 London breakouts): the broker
// connection went down right at the 09:15 bar and placeMarketOrder RETURNED
// {success:false, "...not connected to broker yet..."} rather than throwing, so the retry
// above never ran -- and the rejected record stayed in positionStore, so hasExecuted()
// blocked that pair's breakout (deterministic id per pair/direction/day) for the whole day.
// "Not connected to broker yet" means the request never reached the broker, so retrying is
// safe from double-fills (unlike a timeout/reset, which may have landed -- deliberately NOT
// retried here). Outages last seconds to a few minutes, so retry for about two minutes;
// every attempt re-runs attemptExecution's price-drift, spread and risk checks, so a
// breakout that has run away from its entry is still refused rather than chased.
const MAX_NOT_CONNECTED_RETRIES = 8;
const NOT_CONNECTED_RETRY_DELAY_MS = 15_000;

/** True only for a rejection that provably never reached the broker, so a retry can't double-fill. */
export function isNotConnectedRejection(message: string | undefined): boolean {
  return !!message && /not connected to broker yet/i.test(message);
}

async function attemptExecutionWithRetry(signal: Signal, accountKey: AccountKey): ReturnType<typeof attemptExecution> {
  let notConnectedRetries = 0;
  for (let attempt = 0; ; attempt++) {
    try {
      const result = await attemptExecution(signal, accountKey);
      if (
        result.status === "rejected" &&
        isNotConnectedRejection(result.trade.rejectReason) &&
        notConnectedRetries < MAX_NOT_CONNECTED_RETRIES &&
        positionStore.releaseRejected(signal.id, accountKey)
      ) {
        notConnectedRetries++;
        console.error(
          `[auto-execution] broker not connected executing ${signal.pair} ${signal.id} (retry ${notConnectedRetries}/${MAX_NOT_CONNECTED_RETRIES} in ${NOT_CONNECTED_RETRY_DELAY_MS / 1000}s)`
        );
        await new Promise((resolve) => setTimeout(resolve, NOT_CONNECTED_RETRY_DELAY_MS));
        continue;
      }
      return result;
    } catch (error) {
      if (!isTransientConnectionError(error) || attempt >= MAX_EXECUTION_RETRIES) throw error;
      console.error(
        `[auto-execution] transient connection error executing ${signal.pair} ${signal.id} (attempt ${attempt + 1}/${MAX_EXECUTION_RETRIES + 1}), retrying:`,
        error
      );
      await new Promise((resolve) => setTimeout(resolve, EXECUTION_RETRY_DELAY_MS));
    }
  }
}

// Purely informational -- narrates WHY a signal that otherwise qualified (already
// buy/strong_buy tier, already past the source/rangeEngine/lock/acknowledgement gates
// above) didn't end up auto-firing. Never itself changes whether a trade happens; see
// NotificationPrefs.autopilotBlocked's own doc comment for why the lock/kill-switch/
// engine-mode skips are deliberately NOT routed through this (self-evident, repetitive).
function notifyBlocked(signal: Signal, reason: string): void {
  void sendNotification({
    category: "signal_blocked",
    title: `JUDE AI — Signal held back: ${signal.pair}`,
    body: reason,
    data: { signalId: signal.id, pair: signal.pair },
  });
}

/** The signal as the DEMO account should trade it: a London breakout gets the demo account's own stop
 * multiple, which now mirrors live's wider-stop switch. When LIVE's own switch is already on,
 * the published signal is already widened, so it is never widened twice. Everything else is untouched.
 * The id is unchanged -- the execution ledger is keyed per account. */
export function signalForAccount(signal: Signal, accountKey: AccountKey): Signal {
  if (accountKey !== "demo" || signal.source !== "london_breakout") return signal;
  if (loadExecutionConfig("live").londonStopMultiple > 1) return signal;
  return applyLondonStop(signal, loadExecutionConfig("demo").londonStopMultiple);
}

/** Records this signal's outcome in the in-memory activity trail (see
 * autoExecutionActivity.ts's own doc comment) -- called at every exit point below,
 * including the early gates that stop a signal before attemptExecution is ever called,
 * so "did the autopilot even see this signal, and what happened to it" never again
 * requires a manual database query to answer. */
function recordOutcome(signal: Signal, accountKey: AccountKey | null, result: string): void {
  recordAttempt({ signalId: signal.id, pair: signal.pair, tier: signal.tier, source: signal.source, direction: signal.direction, account: accountKey, result });
  const streakAlert = noteAutopilotOutcome(result, signal.pair);
  if (streakAlert) void sendNotification(streakAlert);
}

function recordHiddenOutcome(signal: Signal, accountKey: AccountKey | null, result: string): void {
  recordHiddenAttempt({ signalId: signal.id, pair: signal.pair, tier: signal.tier, source: signal.source, direction: signal.direction, account: accountKey, result });
}

/**
 * Pure. True if this pair+timeframe already has an open, currently-losing position on
 * this account IN THE SAME DIRECTION as the incoming signal -- the autopilot's per-
 * pair/timeframe brake against piling more risk onto a trade that's already going
 * against it. Deliberately direction-scoped, not "any open trade on this pair+
 * timeframe": an OPPOSITE-direction signal must still pass straight through, since
 * that's the recovery path -- positionInvalidation.ts closes the losing trade and this
 * same event lets autoExecutionListener open the new, opposite-direction one, both
 * firing off the one fresh signal. Blocking here too would trap a losing position open
 * forever instead of letting it flip.
 *
 * Once the losing trade is actually closed (its own SL/TP, or that invalidation close),
 * this simply returns false again next time -- ordinary signal-driven auto-execution
 * resumes on its own, no separate re-arm step needed.
 *
 * Reads live broker P/L (OpenPosition.profit) rather than recomputing favorable/adverse
 * from raw price -- correct out of the box across pairs with different quote currencies
 * and pip values, matching positionManager.ts's own preference for broker-reported state
 * over re-derived math wherever it's available.
 */
export function hasAdverseOpenPosition(
  pair: Pair,
  timeframe: Timeframe,
  direction: "long" | "short",
  openTrades: ExecutedTrade[],
  openPositions: OpenPosition[]
): boolean {
  const positionsById = new Map(openPositions.map((position) => [position.id, position]));
  return openTrades.some((trade) => {
    if (trade.status !== "filled" || !trade.brokerPositionId) return false;
    if (trade.pair !== pair || trade.timeframe !== timeframe || trade.direction !== direction) return false;
    const live = positionsById.get(trade.brokerPositionId);
    return live !== undefined && live.profit < 0;
  });
}

/**
 * The ONLY place a signal can auto-execute without a manual click. Subscribes to the
 * same eventBus "signal" events the SSE stream already consumes -- a second subscriber,
 * not a change to signalEngine.ts, which stays a pure, side-effect-free function.
 *
 * Checks engine mode fresh on every event (never cached) -- mode can only reach "live"
 * via an explicit, server-validated confirmation (engineMode.ts), and this listener
 * never sets it, only reads it.
 *
 * Deliberately ignores signal.source === "tradingview": that source already has its own
 * dedicated, always-live execution path (the webhook route calls attemptExecution
 * directly, unconditionally, regardless of engine mode). Reacting to it here too would
 * risk auto-firing a TradingView alert against the demo account as a side effect of
 * whatever engine mode happens to be selected -- behavior that integration was never
 * designed for.
 *
 * source === "mean_reversion" (rangeEngine.ts) additionally requires
 * executionConfig.ts's rangeEngineEnabled for the target account -- that engine has no
 * backtest history yet, so it ships detection-only (visible on the dashboard, never
 * executed) until explicitly turned on. source === "trend_continuation"
 * (trendContinuationEngine.ts) is the same posture, gated on trendContinuationEnabled --
 * it DOES have a real backtest behind it (see that file's own doc comment), but still
 * ships opt-in, same as Range Engine did.
 *
 * Reacts to a signal from any of the three signal engines (15m/30m/1h -- see
 * metaApiConnection.ts's SIGNAL_TIMEFRAMES) equally; nothing here narrows that set on
 * its own. hasAdverseOpenPosition below is what actually stops the autopilot from
 * piling onto a pair+timeframe that's already going against it, independent of which of
 * the three timeframes that is.
 */
export function startAutoExecutionListener(): void {
  if (started) return;
  started = true;

  eventBus.subscribe((event) => {
    if (event.type !== "signal") return;
    if (
      event.signal.source !== "smc" &&
      event.signal.source !== "mean_reversion" &&
      event.signal.source !== "trend_continuation" &&
      event.signal.source !== "breakout_4h" &&
      event.signal.source !== "london_breakout" &&
      event.signal.source !== "tokyo_breakout"
    )
      return;

    // The direct answer to "is the listener even receiving signals at all" -- recorded
    // for every signal it looks at, before any gate below has a chance to stop it. See
    // autoExecutionActivity.ts's own doc comment for why this exists.
    console.log(`[auto-execution] signal seen: ${event.signal.pair} ${event.signal.tier} ${event.signal.source} ${event.signal.id} mode=${getEngineMode()}`);
    // A switched-off engine stops here, ahead of the lock and mode gates, so it can't reach
    // the operator's activity trail through one of them (see signalVisibility.ts).
    if (isFromDisabledEngine(event.signal)) {
      recordHiddenOutcome(event.signal, null, event.signal.source === "mean_reversion" ? "blocked: range_engine_disabled" : "blocked: trend_continuation_disabled");
      return;
    }
    const autopilotSources = loadExecutionConfig("live").autopilotSources;
    if (autopilotSources.length === 0 || autopilotSources.includes(event.signal.source)) {
      recordSignalSeen(event.signal.pair, event.signal.tier, event.signal.source);
    }

    // The operator's own manual master switch for the autopilot specifically -- see
    // autopilotLock.ts's doc comment for how this differs from the kill switch (which
    // also blocks manual clicks) and from engine mode (analysis/demo/live).
    if (isAutopilotLocked()) {
      console.log(`[auto-execution] skip ${event.signal.pair} ${event.signal.id}: autopilot is locked`);
      recordOutcome(event.signal, null, "blocked: autopilot_locked");
      return;
    }

    // Demo-only test switch (engineSwitchSetting.ts): SMC / Range / Trend trade on the demo account and never reach the
    // live path below, whatever the engine mode. Fire-and-forget like the demo shadow, with its own catch.
    if (isDemoOnlyEngine(event.signal.source)) {
      if (!autoExecutionAccount(getEngineMode())) {
        recordOutcome(event.signal, null, "blocked: analysis_mode");
      } else if (!isAccountConfigured("demo")) {
        recordOutcome(event.signal, "demo", "blocked: demo_account_not_set_up");
      } else {
        void attemptExecutionWithRetry(event.signal, "demo")
          .then((result) => {
            recordOutcome(event.signal, "demo", `demo_only_engine: ${result.status}`);
            console.log(`[demo-only-engine] ${event.signal.pair} ${event.signal.direction} ${event.signal.id}: ${result.status}`);
          })
          .catch((error: unknown) => console.error(`[demo-only-engine] error on ${event.signal.pair} ${event.signal.id}:`, error));
      }
      return;
    }

    // Demo shadow (demoShadowSetting.ts): a second, independent attempt on the demo account so the engine
    // can be watched with no money at risk. Fire-and-forget with its own catch -- it can never delay,
    // block or alter the live attempt below, and it logs how long after the signal the order went out.
    if (
      shouldShadowToDemo({
        enabled: isDemoShadowEnabled(),
        demoConfigured: isAccountConfigured("demo"),
        mode: getEngineMode(),
        locked: false, // the lock check above already returned when the autopilot is locked
        source: event.signal.source,
        autopilotSources,
      })
    ) {
      // The demo copy practises the wider London stop (the live signal is only widened when LIVE's own
      // switch is on, so never widen twice). Its id is unchanged: the ledger is keyed per account.
      const shadowed = signalForAccount(event.signal, "demo");
      void attemptExecutionWithRetry(shadowed, "demo")
        .then((result) => {
          console.log(`[demo-shadow] ${shadowed.pair} ${shadowed.direction} ${shadowed.id}: ${result.status} (${entryDelayText(shadowed.barClosedAt, Date.now()) ?? "no bar time"})`);
        })
        .catch((error: unknown) => console.error(`[demo-shadow] error on ${shadowed.pair} ${shadowed.id} (ignored, live unaffected):`, error));
    }

    // Member demo pilot (lib/members): the same London/Tokyo breakout is also placed on each approved member's own DEMO
    // account. Fire-and-forget with its own catch, like the demo shadow above, so it can never delay, block or alter
    // the owner's own trade. Off unless the pilot's master switch is on and a credential key is set.
    if (shouldCopyToMembers({ enabled: true, mode: getEngineMode(), source: event.signal.source, autopilotSources })) {
      void copySignalToMembers(event.signal)
        .then((r) => {
          if (r.attempted > 0) console.log(`[member-pilot] ${event.signal.pair} ${event.signal.direction} ${event.signal.id}: ${r.placed}/${r.attempted} members copied`);
        })
        .catch((error: unknown) => console.error(`[member-pilot] error on ${event.signal.pair} ${event.signal.id} (ignored, owner's engine unaffected):`, error));
    }

    const accountKey = autoExecutionAccount(getEngineMode());
    if (!accountKey) {
      recordOutcome(event.signal, null, "blocked: analysis_mode");
      return; // ANALYSIS: no-op
    }

    if (event.signal.source === "mean_reversion" && !loadExecutionConfig(accountKey).rangeEngineEnabled) {
      recordHiddenOutcome(event.signal, accountKey, "blocked: range_engine_disabled");
      return;
    }
    // AUTOPILOT_SOURCES (executionConfig.ts): an engine left out still finds signals for the
    // dashboard, it just never trades them.
    const sources = loadExecutionConfig(accountKey).autopilotSources;
    if (sources.length > 0 && !sources.includes(event.signal.source)) {
      // Durable log only: these filled the operator's activity lists with engines that never
      // trade (2026-11-07), hiding the London breakout's own attempts.
      recordHiddenOutcome(event.signal, accountKey, "blocked: engine_not_in_autopilot");
      return;
    }
    if (event.signal.source === "trend_continuation" && !loadExecutionConfig(accountKey).trendContinuationEnabled) {
      recordHiddenOutcome(event.signal, accountKey, "blocked: trend_continuation_disabled");
      return;
    }

    // See AUTO_EXECUTION_EXCLUDED_PAIRS's own doc comment (types.ts) -- LIVE only,
    // deliberately: DEMO auto-execution on an excluded pair is exactly how it earns its
    // way off this list (real, evidence-generating demo trade history), so blocking it
    // there too would freeze the pair in "excluded" forever with no path off it. Manual
    // trades, on-demand "Check a pair", and backtesting are all unaffected on EITHER
    // account, since none of those go through this listener. Silent (no push
    // notification), same as the two config-disabled checks just above -- an expected,
    // standing configuration state, not a surprising "why didn't this fire" moment.
    if (accountKey === "live" && !isAutoExecutionEligible(event.signal.pair)) {
      console.log(`[auto-execution] skip ${event.signal.pair} ${event.signal.id}: pair excluded from LIVE auto-execution (no track record yet)`);
      recordOutcome(event.signal, accountKey, "blocked: pair_excluded_from_live_auto_execution");
      return;
    }

    // A halt/cooldown that has since cleared on its own (day rollover, cooldown timer)
    // still blocks auto-execution here until a human explicitly acknowledges it (see
    // riskState.ts's own doc comment) -- manual confirm-mode execution is unaffected,
    // it already has a human reviewing every trade via the proposal/approve flow.
    const equity = getAccountInformation(accountKey)?.equity ?? 0;
    if (requiresAcknowledgement(riskState.current(Date.now(), equity, accountKey))) {
      // Every other block reason below (and above, via attemptExecutionWithRetry's own
      // outcome handling) already pushes a notification -- this one silently didn't,
      // a real gap found 2026-09-18 auditing why zero SMC-sourced trades appeared in six
      // days of a genuinely qualifying signal existing. A halt/cooldown awaiting review
      // is exactly the kind of "signal fired, nothing happened, and you'd have no way to
      // know" case notifyBlocked exists for.
      const reason = `A qualifying ${event.signal.direction} ${event.signal.pair} signal fired, but auto-execution is paused pending your review of a risk halt/cooldown -- acknowledge it in Settings if you want this (or future) signals to fire.`;
      notifyBlocked(event.signal, reason);
      recordBlockedOutcome(event.signal.id, "risk_ack_required", reason);
      recordOutcome(event.signal, accountKey, "blocked: risk_ack_required");
      return;
    }

    // Per-pair/timeframe brake: don't add to a same-direction position that's already
    // carrying a loss -- wait for it to close (SL/TP, or an opposite-signal invalidation
    // close) before this same slot is allowed to auto-fire again in that direction. An
    // opposite-direction signal passes straight through -- see hasAdverseOpenPosition's
    // own doc comment for why that's the intended recovery/reversal path.
    const openTrades = positionStore.all().filter((trade) => trade.account === accountKey && trade.status === "filled");
    if (hasAdverseOpenPosition(event.signal.pair, event.signal.timeframe, event.signal.direction, openTrades, getOpenPositions(accountKey))) {
      const reason = `Your existing ${event.signal.direction} ${event.signal.pair} ${event.signal.timeframe} position is currently losing -- waiting for it to close before adding another in the same direction.`;
      console.log(`[auto-execution] skip ${event.signal.pair} ${event.signal.timeframe} ${event.signal.id} (${accountKey}): ${reason}`);
      notifyBlocked(event.signal, reason);
      recordBlockedOutcome(event.signal.id, "adverse_position", reason);
      recordOutcome(event.signal, accountKey, "blocked: adverse_position");
      return;
    }

    // In DEMO mode the demo account is the one trading, so it gets its own stop (the wider London stop
    // trial) exactly as the shadow copy does; a LIVE-mode attempt keeps the signal as published.
    const toTrade = accountKey === "demo" ? signalForAccount(event.signal, "demo") : event.signal;
    attemptExecutionWithRetry(toTrade, accountKey)
      .then((result) => {
        // "duplicate"/"rejected"/"filled" are either uninteresting (idempotency replay)
        // or already notified elsewhere (order_rejected in executionEngine.ts itself,
        // trade_opened on fill) -- only the two silent-by-default outcomes get a signal_
        // blocked push here. Every outcome still lands in the activity trail (and,
        // for the two silent ones, blockedOutcomeStore -- see that module's own doc
        // comment on why a signal auto-executed with no client-side click needs this to
        // seed the dashboard card's status the way a manual attempt already does).
        if (result.status === "blocked") {
          notifyBlocked(event.signal, result.reason);
          recordBlockedOutcome(event.signal.id, result.code, result.reason);
          recordOutcome(event.signal, accountKey, `blocked: ${result.code}`);
        } else if (result.status === "skipped_sizing") {
          notifyBlocked(event.signal, result.reason);
          recordBlockedOutcome(event.signal.id, SKIPPED_SIZING_CODE, result.reason);
          recordOutcome(event.signal, accountKey, "skipped_sizing");
        } else if (result.status === "filled") {
          recordOutcome(event.signal, accountKey, "filled");
          // Live copy (lib/members): only after the OWNER's own real-money trade filled, and only while the engine is
          // in live mode. Approved live members get the same breakout on their own accounts, each under its own,
          // stricter limits. Fire-and-forget with its own catch: it can never touch the owner's trade.
          if (accountKey === "live" && shouldCopyToLiveMembers({ enabled: true, mode: getEngineMode(), source: event.signal.source, autopilotSources })) {
            void copySignalToLiveMembers(event.signal)
              .then((r) => {
                if (r.attempted > 0) console.log(`[member-live] ${event.signal.pair} ${event.signal.direction} ${event.signal.id}: ${r.placed}/${r.attempted} live members copied`);
              })
              .catch((error: unknown) => console.error(`[member-live] error on ${event.signal.pair} ${event.signal.id} (ignored, owner's trade unaffected):`, error));
          }
        } else if (result.status === "rejected") {
          recordOutcome(event.signal, accountKey, `rejected: ${result.trade.rejectReason ?? "unknown"}`);
        } else {
          recordOutcome(event.signal, accountKey, "duplicate");
        }
      })
      .catch((error: unknown) => {
        console.error(`[auto-execution] error executing ${event.signal.pair} ${event.signal.id} (${accountKey}):`, error);
        // Previously silent beyond this log line -- a real gap (2026-09-08): a signal
        // that fired but couldn't auto-execute even after retrying gave the operator no
        // signal anything had gone wrong at all, only discoverable by noticing the
        // trade never appeared and placing it manually themselves. Every other failure
        // path here already pushes a notification (notifyBlocked above); this was the
        // one silent exception.
        const message = error instanceof Error ? error.message : String(error);
        void sendNotification({
          category: "signal_blocked",
          title: `JUDE AI — Auto-execution failed: ${event.signal.pair}`,
          body: `A qualifying ${event.signal.direction} signal fired but couldn't be auto-placed (connection issue) -- place it manually if you still want this trade.`,
          data: { signalId: event.signal.id, pair: event.signal.pair },
        });
        recordBlockedOutcome(event.signal.id, "auto_execution_error", message);
        recordOutcome(event.signal, accountKey, `error: ${message}`);
      });
  });
}
