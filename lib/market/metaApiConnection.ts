// The package's default ESM entry point ("metaapi.cloud-sdk") resolves to a browser
// build that references `window` at module scope and crashes under Node. Use the
// explicit Node build instead — see https://github.com/metaapi/metaapi-javascript-sdk.
import { BREAKOUT_SIGNAL_ID_PREFIX } from "./strategies/candidates";
import MetaApi, { SynchronizationListener } from "metaapi.cloud-sdk/node";
import type {
  MarketDataSubscription,
  MarketDataUnsubscription,
  MetatraderAccount,
  MetatraderCandle,
  MetatraderDeal,
  MetatraderSymbolPrice,
  MetatraderTradeResponse,
  StreamingMetaApiConnectionInstance,
  TrailingStopLoss,
} from "metaapi.cloud-sdk/node";
import type { AccountInfo, AccountKey, Candle, OpenPosition, Pair, SetupValidity, SymbolSpec, Timeframe } from "./types";
import { AUTO_EXECUTION_EXCLUDED_PAIRS, PAIRS } from "./types";
import { candleStore, isValidCandle } from "./candleStore";
import { priceStore } from "./priceStore";
import { eventBus } from "./eventBus";
import { evaluateSignalDualDirection, evaluateSpecificDirection } from "./signalEngine";
import { evaluateRangeSignal } from "./rangeEngine";
import { evaluateTrendContinuation } from "./trendContinuationEngine";
import { confirmsDirection, M5_CONFIRMATION_BARS } from "./m5Confirmation";
import { publishSignal } from "./signalPublisher";
import { predictionStore } from "./predictionStore";
import { primePredictionsFromHistory } from "./predictionPrimer";
import { HISTORICALLY_SUBSCRIBED_PAIRS, brokerSymbol, pairForBrokerSymbol } from "./symbols";
import { dataAccountKey } from "./livePause";
import { seedHistoricalCandles } from "./seedHistory";
import { startHigherTimeframeRefresh } from "./higherTimeframeRefresh";
import { TIMEFRAME_MS } from "./timeframes";
import { logEvaluation } from "./evaluationLog";
import { loadExecutionConfig } from "./executionConfig";
import { isEngineOn } from "./signalVisibility";
import { isDailyLossBreached } from "./riskManager";
import { riskState } from "./riskState";
import { sendNotification } from "./pushNotifier";
import { isPending } from "./pendingInvalidationClose";
import { calculateAdx } from "./indicators/adx";
import { calculateAtr } from "./indicators/atr";
import { detectMarketRegime } from "./marketRegime";
import { assessPositionRisk, assessSetupValidity } from "./positionRiskNarration";
import { getLastPositionRiskLevel, setLastPositionRiskLevel, getLastSetupStatus, setLastSetupStatus } from "./positionRiskStore";
import { generateTradeRetrospective } from "../chat/tradeRetrospective";
import { checkNews } from "./newsFilter";
import { emaTrendDirection, emaTrendGapPct } from "./indicators/emaTrend";
import { scoreSetupQuality } from "./setupQualityScore";
import {
  tradeJournal,
  getConfidenceCalibration,
  defaultCalibrationMinSamples,
  calibrationMilestoneNotifications,
  computeDurationStats,
  isRunningLongForALoss,
  DEFAULT_DURATION_MIN_SAMPLES,
  type JournalCloseReason,
} from "./tradeJournal";
import { getLastDurationCaution, setLastDurationCaution } from "./positionDurationCautionStore";
import { positionStore } from "./positionStore";
import { consume as consumeInvalidationMark } from "./invalidationMarker";
import { dealDedup } from "./dealDedup";
import { recordFillPriceCheck } from "./fillPriceCheckLog";
import { fastPollDue } from "./breakoutBarPoll";
import { candlesToBackfill } from "./candleBackfill";
import { limitedGetHistoricalCandles, type HistoricalCandleSource } from "./candleSource";
import { isBridgeConfigured, bridgeClient } from "./backends/mt5Bridge/bridgeClient";
import {
  bridgeAccountInformation,
  bridgeCandleSource,
  bridgeConnectionStatus,
  bridgeOpenPositions,
  bridgeRawPositionIds,
  bridgeSymbolSpecification,
  bridgeSymbolTradingInfo,
  reconnectBridge,
  refreshBridgeStateNow,
  setBridgeTrailingStop,
  startBridge,
  type ClosedDealEvent,
} from "./backends/mt5Bridge/bridgeConnection";

/**
 * Which broker backend this process talks to. "metaapi" (the default, and the original
 * backend) streams through MetaApi's cloud; "mt5bridge" polls the self-hosted Python
 * bridge in mt5-bridge/ (MetaTrader5 terminal on a Windows machine, no third party) --
 * see backends/mt5Bridge/bridgeConnection.ts. Every exported function in this file keeps
 * its exact signature on both, so nothing outside this file knows or cares which is live.
 */
export function usesMt5Bridge(accountKey?: AccountKey): boolean {
  if (process.env.MARKET_BACKEND === "mt5bridge") return true;
  // Per-account override (operator request 2026-11-20): the DEMO account alone can run through the
  // self-hosted bridge on the VPS while LIVE stays on MetaApi, so the demo trial never depends on
  // MetaApi's broker login. Live is never switched by this -- it needs MARKET_BACKEND itself.
  return accountKey === "demo" && process.env.MARKET_BACKEND_DEMO === "mt5bridge";
}

// Three independent signal engines run concurrently per pair, one per timeframe --
// each closed candle on any of these is evaluated on its own, sharing the same
// higherTimeframes (h1/h4/d1) trend-confirmation stack (see the call site below).
// For the "1h" engine specifically, higherTimeframes.h1 ends up being the exact same
// candles as the signal series itself, making that one trend-agreement check
// self-referential -- still a real check (H1 EMA50/200 vs. the implied direction),
// just tautological-sounding; not special-cased since it's harmless and avoids
// branching complexity in signalEngine.ts for a cosmetic redundancy.
// Exported so maintenanceCheck.ts's market-data scan checks the exact same set of
// timeframes the live signal engines actually evaluate against, never a hand-duplicated copy.
export const SIGNAL_TIMEFRAMES: Timeframe[] = ["15m", "30m", "1h"];
const TRACKED_TIMEFRAMES: Timeframe[] = ["5m", "15m", "30m", "1h", "4h", "1d"];

// The demo account exists purely as a second AUTO-EXECUTION target for DEMO engine mode
// -- never a second price feed or a second signal engine. Only "live" writes into the
// shared candleStore/priceStore/signalStore or calls evaluateSignal(); if both accounts
// published market data, two connections streaming the same broker prices would race to
// write duplicate/conflicting candle and signal events. The demo connection still needs
// its own terminalState (for getAccountInformation/getSymbolSpecification/position count
// when executing against it), which the SDK maintains internally regardless of what this
// listener does with the events.
// Shared between the initial per-pair subscribe loop and onSubscriptionDowngraded's own
// recovery re-subscribe below, so the two can never silently drift apart. No "5m" here
// on purpose -- it's the one Timeframe value that's neither a SIGNAL_TIMEFRAMES entry
// (no signal engine ever evaluates it) nor part of higherTimeframes (h1/h4/d1), nor
// selectable on the dashboard chart (see TimeframeSelector.tsx's own comment) -- a live
// subscription for it was pure unused cost. Dropping it was the direct fix for MetaApi
// repeatedly downgrading (removing candle subscriptions from) XAUUSDm/XAGUSDm/USOILm/
// UKOILm due to rate limits, seen continuously in production logs -- those symbols
// stopped receiving live candle updates at all while downgraded, which is what
// "candlesticks not moving" actually was. /api/candles still answers a "5m" request
// from seedHistory.ts's one-time REST-fetched snapshot, it just won't tick live. M5
// entry confirmation (see fetchRecentCandles below) deliberately does NOT change this --
// it fetches on demand via REST only at the rare moment a signal is about to fire, never
// a live stream, so it can't reintroduce the same problem.
//
// Also no "4h"/"1d" here anymore, for the identical reason, applied later (2026-09-01):
// higherTimeframeRefresh.ts now keeps candleStore's 4h/1d fresh via periodic REST polling
// instead. Those two are only ever read for the D1/H4 trend-agreement gate (an EMA20/50
// read that only meaningfully changes once every few hours, or once a day) -- a live
// tick-by-tick stream for them was the same class of unused subscription cost 5m was,
// and this account's total subscription load had grown enough that MetaApi's rate-limit
// downgrade storms were recurring repeatedly through a live evening even with the
// serialized recovery queue (metaApiConnection.ts's own MarketSyncListener) correctly
// containing each individual episode -- that fix makes recovery clean, it can't reduce
// the account's total subscribed load, which is what actually needed cutting. Only H1
// stays live among the three higherTimeframes now.
const LIVE_MARKET_DATA_SUBSCRIPTIONS: MarketDataSubscription[] = [
  { type: "quotes" },
  { type: "candles", timeframe: "15m" },
  { type: "candles", timeframe: "30m" },
  { type: "candles", timeframe: "1h" },
];

// These two tiers are both currently EMPTY. USOIL went back to full subscriptions on
// 2026-09-04 (operator request -- a quote-only pair gets no live candles, so "Check a
// pair", manual-trade suggestions, and both signal engines silently can't work on it,
// which defeated the point of tracking it), and USD/CHF left the active set entirely the
// same day. The machinery stays: this account's server-side credit budget has forced
// symbols into these tiers before (see the PAIRS history comment in types.ts) and may
// again -- and it did: on 2026-10-29 the account logged 2,185 "downgraded due to rate
// limits" events in six hours and no signal reached the autopilot all day. USD/CAD (951)
// and XAG/USD (590) took most of them, so both drop to quotes + 1h here, freeing 4 of the
// 24 live streams. Their 15m/30m candles still arrive via refreshStaleLivePairsOnce's
// REST safety net (which covers every PAIR x SIGNAL_TIMEFRAME), so both engines keep
// working on them -- just from polled rather than streamed candles.
// 2026-11-04, during London: silver's downgrades ran at ~100/min and froze GBP/USD, EUR/USD
// and gold quotes for 8+ minutes. Gold and silver can't be traded on the operator's ~$587
// account (a 0.01 lot over their Asian range risks 19-25%), so they drop to quotes only,
// and USOIL joins USD/CAD on quotes + 1h -- freeing 6 more live streams for GBP/USD and
// EUR/USD, the pairs the London breakout actually trades. Every pair's 15m/30m candles
// still arrive by REST (refreshStaleLivePairsOnce / refreshDowngradedPairsOnce).
// 2026-11-07: gold and silver left PAIRS for AUD/USD and AUD/JPY, which join USD/CAD and USOIL on
// quotes + 1h -- 16 live streams in all, down from 24 before the 11-04 storm.
// 2026-12-04: AUD/JPY, USD/CAD and AUD/USD still asked for a streamed 1h candle and were downgraded
// ~2,400 times in 20 hours (the server removes it every time). They get every candle by REST anyway (they
// stay in REDUCED_CANDLE_PAIRS, which the per-minute REST refresh and the fast breakout poll read), so
// the stream was pure rate-limit cost. Quotes only: same trades, no downgrade storm.
const QUOTE_ONLY_PAIRS = new Set<Pair>(["AUD/JPY", "USD/CAD", "AUD/USD"]);
const REDUCED_CANDLE_PAIRS = new Set<Pair>(["USD/CAD", "USOIL", "AUD/USD", "AUD/JPY"]);

function liveSubscriptionsForPair(pair: Pair): MarketDataSubscription[] {
  if (QUOTE_ONLY_PAIRS.has(pair)) return [{ type: "quotes" }];
  if (!REDUCED_CANDLE_PAIRS.has(pair)) return LIVE_MARKET_DATA_SUBSCRIPTIONS;
  return [{ type: "quotes" }, { type: "candles", timeframe: "1h" }];
}

// MetaApi's real documented limit (https://metaapi.cloud/docs/client/rateLimiting/) for
// the subscribeToMarketData call itself is 10 requests per account per 60 seconds --
// ACCOUNT-WIDE, not per-symbol. Spacing every call 6.5s apart (just past the
// mathematical minimum of 60/10=6s, for margin) is what actually respects this for any
// pair count -- shared here between connect()'s own initial paced subscribe loop and
// MarketSyncListener's downgrade-recovery queue below, which used to give every
// downgraded symbol its own fully independent retry timer instead of sharing this same
// pacing. That was the direct cause of a real production incident (2026-08-31): when a
// whole batch of pairs downgrades together (exactly what happens at the weekly market
// reopen), their independent jittered retries landed back in roughly the same window
// too, collectively re-tripping this same account-wide budget and downgrading the same
// batch again -- an 8-hour, self-sustaining storm across every monitored pair.
const SUBSCRIBE_STAGGER_MS = 6500;

// Real, confirmed incident (2026-09-16): the stale-unsubscribe loop below tries to clean
// up EVERY historically-named Pair (see ALL_PAIRS), not just today's PAIRS -- on a
// brand-new account on a DIFFERENT broker (nothing in ALL_PAIRS was ever actually
// subscribed there), several of those names aren't real symbols the broker recognizes at
// all (confirmed for both "UKOIL" and "NFLX" against Deriv). Unsubscribing an
// unrecognized symbol didn't fail fast -- it hung for the SDK's own internal timeout
// (tens of seconds) before finally rejecting, and since this loop awaits each call in
// turn, EVERY unrecognized stale symbol added that same delay on top of the last,
// compounding past the connection watchdog's own 180s patience before the loop ever
// reached the real PAIRS subscribe step. This bounds each individual attempt instead --
// a genuinely slow-but-real unsubscribe still gets a fair 8s, but an unrecognized/never-
// subscribed symbol now fails fast and the loop moves on, rather than requiring a
// BROKER_SYMBOL_OVERRIDE entry (see symbols.ts) for every single historical Pair a new
// broker happens not to recognize.
const STALE_UNSUBSCRIBE_TIMEOUT_MS = 8_000;

// Duck-typed, NOT `instanceof TooManyRequestsError` -- verified directly (require() the
// package the same way webpack/Next.js's CJS interop does, not a Node ESM dynamic
// import(), which gives a misleadingly different export set) that this package's own
// .d.ts LIES about that class being reachable from the "metaapi.cloud-sdk/node" entry
// point actually used here: `typeof require("metaapi.cloud-sdk/node").TooManyRequestsError`
// is really `undefined` at runtime. `instanceof undefined` throws, so that check would
// have taken down every single recovery attempt's error handling in production. This
// shape (status 429 + a metadata.recommendedRetryTime) is instead copied directly from a
// real caught error logged in production, so it's guaranteed to match what's actually
// thrown, independent of which module instance constructed it.
function rateLimitRetryTime(error: unknown): string | Date | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const metadata = (error as { metadata?: unknown }).metadata;
  if (typeof metadata !== "object" || metadata === null) return undefined;
  const retryTime = (metadata as { recommendedRetryTime?: unknown }).recommendedRetryTime;
  return typeof retryTime === "string" || retryTime instanceof Date ? retryTime : undefined;
}

// Applies MetaApi's own recommended retry time with sane bounds -- a real production
// incident hit an entirely different limit than subscribeToMarketData's per-minute cap:
// an hourly per-server CPU-credit budget (ws:subscribeToMarketData, 180000 credits/1h,
// exceededConfig "perServer"), exhausted by a full day of repeated reconnect storms each
// re-subscribing all 18 pairs. A fixed jittered retry (the old behavior) can't know about
// that budget at all and just keeps re-attempting into it. Clamped to [10s, 20min]: never
// so short it re-trips instantly, never so long a single bad reading leaves a symbol dark
// for the rest of the day.
export function retryDelayFromError(error: unknown, fallbackMs: number): number {
  const retryTime = rateLimitRetryTime(error);
  if (retryTime === undefined) return fallbackMs;
  const retryAt = new Date(retryTime).getTime();
  if (Number.isNaN(retryAt)) return fallbackMs;
  return Math.min(Math.max(retryAt - Date.now(), 10_000), 20 * 60 * 1000);
}

// Circuit breaker for onSubscriptionDowngraded -- a real production incident
// (2026-09-01, ~01:50-01:55) showed downgrade EVENTS arriving 10-24 TIMES PER SECOND,
// sustained for minutes, with no reconnect/redeploy anywhere in that window. The
// recovery queue below paces its own subscribeToMarketData calls one per
// SUBSCRIBE_STAGGER_MS (6.5s) -- physically incapable of producing events that fast,
// which rules out "our own recovery calls are re-tripping the limit" (the 2026-08-31
// storm's actual cause) as the mechanism here. This reads as the account's own
// server-side state thrashing independently of anything this app requests -- continuing
// to queue paced, correctly-behaved recovery attempts into that is futile at best, and
// at worst adds marginal load to an already-overloaded account right when it needs
// quiet. DOWNGRADE_STORM_THRESHOLD (10 events/60s) is set well above any plausible
// single legitimate downgrade-and-recover cycle (which should be a rare, isolated
// event) and well below what tonight's actual storm produced.
const DOWNGRADE_STORM_THRESHOLD = 10;
const DOWNGRADE_STORM_WINDOW_MS = 60_000;
const CIRCUIT_COOLDOWN_MS = 20 * 60 * 1000;
// While the circuit is open, every single downgrade event still reaches
// onSubscriptionDowngraded (MetaApi doesn't stop sending them just because this app has
// stopped reacting) -- previously each one logged its own line unconditionally, so a
// storm producing hundreds of events in seconds produced hundreds of synchronous
// console.error calls in that same span. Real cost, not theoretical: console.error is a
// blocking write, and this app's own HTTP request handling shares the same single event
// loop, so a burst like that can measurably compete with serving an unrelated page load
// at the exact moment a storm is happening. The circuit-open STATE doesn't change
// between these redundant logs anyway, so throttling to once per this interval loses no
// real information.
const CIRCUIT_OPEN_LOG_THROTTLE_MS = 5_000;

// Pairs currently missing a live candle subscription -- populated by every
// onSubscriptionDowngraded event regardless of whether the circuit breaker above is open
// (a pair queued for normal recovery is JUST as unable to fire signals in the meantime as
// one the breaker is holding off on), cleared when that pair's subscription is confirmed
// restored (drainRecoveryQueue's success path) or a brand-new connection starts (connect()
// below). Read by refreshDowngradedPairsOnce so a downgraded pair keeps getting evaluated
// for signals off REST-polled candles instead of going dark until its live subscription
// comes back -- see that function's own doc comment for the full reasoning. globalThis-
// keyed for the same cross-module-instance reason every other piece of shared state in
// this file is.
const downgradedPairsKey = Symbol.for("forex-ai.metaApiConnection.downgradedPairs");
type GlobalWithDowngradedPairs = typeof globalThis & { [downgradedPairsKey]?: Set<Pair> };
const gDowngradedPairs = globalThis as GlobalWithDowngradedPairs;
const downgradedPairs: Set<Pair> = gDowngradedPairs[downgradedPairsKey] ?? (gDowngradedPairs[downgradedPairsKey] = new Set());

class MarketSyncListener extends SynchronizationListener {
  // Symbols with a recovery already queued or in flight -- without this, the SAME
  // symbol getting downgraded again before its first recovery has even run stacks a
  // second, third, fourth entry in the queue for no added benefit.
  private pendingRecovery = new Set<string>();
  // Recoveries wait here rather than each scheduling their own independent timer --
  // see drainRecoveryQueue's own doc comment for why an uncoordinated per-symbol timer
  // was the actual bug.
  private recoveryQueue: { symbol: string; isRetry: boolean }[] = [];
  private draining = false;
  // Recent downgrade-event timestamps (any symbol), pruned to the last
  // DOWNGRADE_STORM_WINDOW_MS on every check -- see the circuit-breaker comment above.
  private downgradeTimestamps: number[] = [];
  private circuitOpenUntil = 0;
  // See CIRCUIT_OPEN_LOG_THROTTLE_MS's own doc comment.
  private lastCircuitOpenLogAt = 0;

  // Only set for the "live" account (see connect() below) -- needed so
  // onSubscriptionDowngraded can re-subscribe a downgraded symbol itself, rather than
  // just logging and leaving it broken until the next full reconnect.
  constructor(
    private accountKey: AccountKey,
    private connection?: StreamingMetaApiConnectionInstance,
    private generation?: number
  ) {
    super();
  }

  /**
   * Belt-and-suspenders on top of the paced subscribe loop in connect(): if a symbol
   * still gets downgraded anyway (a temporary tighter limit, a MetaApi-side policy
   * change, a whole-account resubscribe burst like the weekly market reopen), this is
   * what actually recovers it, instead of it silently staying broken until the next
   * full reconnect -- which is what "candlesticks not moving" has been three times now.
   */
  async onSubscriptionDowngraded(
    _instanceIndex: string,
    symbol: string,
    _updates: MarketDataSubscription[],
    unsubscriptions: MarketDataUnsubscription[]
  ): Promise<void> {
    if (this.accountKey !== dataAccountKey() || !this.connection) return;
    if (this.generation !== undefined && connectGeneration.get(this.accountKey) !== this.generation) return;
    // Defensive, not just typed loosely -- a real production log from this exact event
    // showed the SDK's own "updates" argument as undefined despite its declared type
    // promising an array, so "unsubscriptions" isn't trusted to always be one either.
    const lostCandles = Array.isArray(unsubscriptions) && unsubscriptions.some((u) => u.type === "candles");
    if (!lostCandles) return;

    const pair = pairForBrokerSymbol(symbol);
    // A symbol outside today's PAIRS (e.g. a stale/ghost subscription the terminal
    // never released after a since-reverted PAIRS change -- see the explicit
    // unsubscribe-stale-symbols step in connect() above) must never be recovered here.
    // Confirmed as the real mechanism that turned a one-time downgrade into a
    // sustained, self-perpetuating storm: blindly re-subscribing it just spends the
    // same 10-calls/60s account-wide budget legitimate PAIRS symbols share, causing
    // THEM to downgrade next, whose own recovery attempts spend more budget in turn --
    // observed hours after the 2026-08-28 revert, with zero PAIRS change involved.
    if (!pair || !PAIRS.includes(pair)) return;
    if (QUOTE_ONLY_PAIRS.has(pair)) return;
    if (downgradedPairs.has(pair)) return;
    downgradedPairs.add(pair);

    const now = Date.now();
    this.downgradeTimestamps.push(now);
    this.downgradeTimestamps = this.downgradeTimestamps.filter((t) => now - t < DOWNGRADE_STORM_WINDOW_MS);

    if (now < this.circuitOpenUntil) {
      // Storm already declared -- skip, logged at most once per CIRCUIT_OPEN_LOG_THROTTLE_MS
      // (its own doc comment explains why: MetaApi keeps sending these regardless of
      // whether this app reacts, and the circuit-open state doesn't change between them).
      // candleStore keeps serving whatever it last had (stale, never blanked -- same
      // posture as every other failure path in this file), and the periodic
      // higherTimeframeRefresh/seed paths are unaffected since they're independent REST
      // polling, not this subscribe path.
      if (now - this.lastCircuitOpenLogAt >= CIRCUIT_OPEN_LOG_THROTTLE_MS) {
        this.lastCircuitOpenLogAt = now;
        console.error(`[market] ${symbol} (${pair}) downgraded -- circuit open until ${new Date(this.circuitOpenUntil).toISOString()}, skipping recovery`);
      }
      return;
    }

    if (this.downgradeTimestamps.length > DOWNGRADE_STORM_THRESHOLD) {
      this.circuitOpenUntil = now + CIRCUIT_COOLDOWN_MS;
      console.error(
        `[market] downgrade storm detected (${this.downgradeTimestamps.length} events in the last ${DOWNGRADE_STORM_WINDOW_MS / 1000}s) -- ` +
          `opening recovery circuit breaker until ${new Date(this.circuitOpenUntil).toISOString()}. This rate is far beyond what this app's own ` +
          `paced subscribeToMarketData calls (one per ${SUBSCRIBE_STAGGER_MS}ms) could produce, so it isn't this app re-tripping its own limit -- ` +
          `pausing recovery instead of adding more load to an account that's already thrashing server-side.`
      );
      this.recoveryQueue = [];
      this.pendingRecovery.clear();
      return;
    }

    if (this.pendingRecovery.has(symbol)) return;
    this.pendingRecovery.add(symbol);

    console.error(`[market] ${symbol} (${pair}) candle subscription downgraded -- queued for recovery`);
    this.recoveryQueue.push({ symbol, isRetry: false });
    void this.drainRecoveryQueue();
  }

  /**
   * Drains queued recoveries ONE AT A TIME, spaced SUBSCRIBE_STAGGER_MS apart -- the
   * actual fix for a real production incident (2026-08-31): the previous version gave
   * every downgraded symbol its own fully independent timer (a 65-95s jittered wait,
   * then retry). That sounds staggered but isn't, because MetaApi's 10-calls/60s
   * subscribeToMarketData limit is ACCOUNT-WIDE, not per-symbol -- when a whole batch
   * of pairs downgrades together (exactly what happens at the weekly market reopen,
   * when every pair's subscription re-establishes near-simultaneously), their
   * independent jittered retries landed back in roughly the same ~30s window too,
   * collectively re-tripping the same shared budget and downgrading the same batch
   * again. Confirmed directly in production logs: an 8-hour, self-sustaining storm
   * across every monitored pair, still going when this fix was written. A single
   * serialized queue means only one recovery call is ever in flight account-wide at a
   * time, regardless of how many symbols need it -- the same principle connect()'s own
   * initial subscribe loop already uses, just applied to the recovery path too.
   */
  private async drainRecoveryQueue(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    try {
      // One settle period before the FIRST attempt of this drain cycle -- past a full
      // rate-limit window (60s) since the downgrade(s) that started it -- paid once per
      // drain cycle, not stacked per symbol queued into it.
      await new Promise((resolve) => setTimeout(resolve, 65_000 + Math.random() * 10_000));

      while (this.recoveryQueue.length > 0) {
        const next = this.recoveryQueue.shift();
        if (!next || !this.connection) break;
        const { symbol, isRetry } = next;
        try {
          const pair = pairForBrokerSymbol(symbol);
          if (!pair) {
            this.pendingRecovery.delete(symbol);
            continue;
          }
          await this.connection.subscribeToMarketData(symbol, liveSubscriptionsForPair(pair));
          this.pendingRecovery.delete(symbol);
          const recoveredPair = pairForBrokerSymbol(symbol);
          if (recoveredPair) downgradedPairs.delete(recoveredPair);
        } catch (error: unknown) {
          console.error(`[market] ${symbol} recovery re-subscribe failed:`, error);
          // At most 2 attempts total per symbol -- a bounded retry, not a loop. Past
          // that, give up; the next real downgrade event (or the initial paced
          // subscribe loop on the next reconnect) will pick it back up.
          if (!isRetry && rateLimitRetryTime(error) !== undefined) {
            await new Promise((resolve) => setTimeout(resolve, retryDelayFromError(error, 0)));
            this.recoveryQueue.push({ symbol, isRetry: true });
            continue;
          }
          this.pendingRecovery.delete(symbol);
        }
        if (this.recoveryQueue.length > 0) await new Promise((resolve) => setTimeout(resolve, SUBSCRIBE_STAGGER_MS));
      }
    } finally {
      this.draining = false;
    }
  }

  async onSymbolPricesUpdated(_instanceIndex: string, prices: MetatraderSymbolPrice[]): Promise<void> {
    if (prices.length > 0) stateFor(this.accountKey).lastUpdateAt = Date.now();
    if (this.accountKey !== dataAccountKey()) return;

    for (const raw of prices) {
      const pair = pairForBrokerSymbol(raw.symbol);
      if (!pair) continue;

      // A quote with an empty/zero side (seen 2026-10-30 on XAU/USD during a rate-limit
      // storm) is never a real price -- drop it rather than let a 0 reach priceStore (manual
      // trade entry, the drift check) or the dashboard chart's live candle.
      if (!(raw.bid > 0 && raw.ask > 0)) continue;
      const time = raw.time.getTime();
      priceStore.set({ pair, bid: raw.bid, ask: raw.ask, time });
      eventBus.publish({ type: "price", pair, bid: raw.bid, ask: raw.ask, time });
    }
  }

  async onCandlesUpdated(_instanceIndex: string, candles: MetatraderCandle[]): Promise<void> {
    if (this.accountKey !== dataAccountKey()) return; // only the data account subscribes to candles; guard is defense-in-depth

    for (const raw of candles) {
      const pair = pairForBrokerSymbol(raw.symbol);
      if (!pair) continue;
      if (!TRACKED_TIMEFRAMES.includes(raw.timeframe as Timeframe)) continue;
      const timeframe = raw.timeframe as Timeframe;

      const candle: Candle = {
        time: raw.time.getTime(),
        open: raw.open,
        high: raw.high,
        low: raw.low,
        close: raw.close,
        tickVolume: raw.tickVolume,
      };

      await ingestCandle(pair, timeframe, candle);
    }
  }

  /**
   * Drives the revenge-trading cooldown and passive daily-loss detection (riskState /
   * riskManager) off real position closes -- covers the WHOLE account, not just trades
   * this app opened, matching getOpenPositionCount's same philosophy.
   *
   * `onDealAdded` also fires once per historical deal during the initial sync replay --
   * `connection.synchronized` is still false for that replay window and only flips true
   * once it's caught up, so gating on it here stops years of old trade history from being
   * misread as "just happened" on a brand-new connection. That flag does NOT protect
   * against every later reconnect resync, though -- MetaApi has been observed redelivering
   * the same already-closed deal as a fresh onDealAdded event on later resyncs even while
   * `synchronized` reads true throughout, which is what was tripping phantom "N
   * consecutive losses" cooldowns for a single real loss redelivered several times across
   * today's reconnects/restarts. dealDedup.hasProcessed/markProcessed below is the actual
   * fix -- a durable, deal-id-keyed guard that no redelivery can get past twice.
   */
  async onDealAdded(_instanceIndex: string, deal: MetatraderDeal): Promise<void> {
    const state = stateFor(this.accountKey);
    const connection = state.connection;
    if (!connection?.synchronized) return;

    // A deposit or withdrawal (2026-11-14): re-measure the daily-loss limit from it on its own,
    // instead of waiting for the operator to press "I deposited/withdrew".
    if (deal.type === "DEAL_TYPE_BALANCE") {
      if (dealDedup.hasProcessed(deal.id)) return;
      dealDedup.markProcessed(deal.id, this.accountKey, Date.now());
      const amount = deal.profit ?? 0;
      const equity = connection.terminalState.accountInformation?.equity;
      if (amount === 0 || equity === undefined) return;
      riskState.shiftStartOfDayEquity(Date.now(), amount, equity, this.accountKey);
      console.log(`[metaapi] balance deal ${deal.id} (${this.accountKey}): ${amount > 0 ? "deposit" : "withdrawal"} of ${Math.abs(amount)} -- daily-loss baseline moved with it`);
      void sendNotification({
        category: "risk_alert",
        title: `JUDE AI — ${amount > 0 ? "Deposit" : "Withdrawal"} noticed: $${Math.abs(amount).toFixed(2)}`,
        body: "The daily loss limit now counts from your new balance, so this can't stop the autopilot. No need to press \"I deposited/withdrew\".",
      }).catch(() => {});
      return;
    }

    const isPositionClose = deal.entryType === "DEAL_ENTRY_OUT" || deal.entryType === "DEAL_ENTRY_OUT_BY";
    const isTradeDeal = deal.type === "DEAL_TYPE_BUY" || deal.type === "DEAL_TYPE_SELL";
    if (!isPositionClose || !isTradeDeal) return;

    if (dealDedup.hasProcessed(deal.id)) {
      console.log(`[metaapi] onDealAdded: deal ${deal.id} already processed for ${this.accountKey} -- skipping redelivered event`);
      return;
    }

    const equity = connection.terminalState.accountInformation?.equity;
    if (equity === undefined) return;

    handleClosedDeal(this.accountKey, deal, equity);
  }
}

/**
 * Everything a genuinely new position close drives -- notification, trade journal, the
 * revenge-trading cooldown and the passive daily-loss halt. Shared by MetaApi's
 * onDealAdded push (above) and the MT5 bridge's deal poller (bridgeConnection.ts's
 * pollDeals), each of which has already filtered to closing trade deals and checked
 * dealDedup before calling this.
 */
function handleClosedDeal(accountKey: AccountKey, deal: ClosedDealEvent, equity: number): void {
  const now = Date.now();
  dealDedup.markProcessed(deal.id, accountKey, now);
  const config = loadExecutionConfig(accountKey);

  const pair = deal.symbol ? pairForBrokerSymbol(deal.symbol) : undefined;
  // Consumed exactly once here, before either reader below -- invalidationMarker's own
  // consume() deletes the mark on read (deliberately single-use, see its own doc
  // comment), so the notification and the journal entry must share this one read
  // rather than each calling consume() independently, which would silently starve
  // whichever ran second.
  const wasInvalidation = deal.positionId !== undefined && consumeInvalidationMark(deal.positionId);
  if (pair) {
    const closeNotification = closedPositionNotification(pair, deal, accountKey, wasInvalidation);
    void sendNotification(closeNotification);
  }
  // Sibling recording action alongside the notification above -- never alters the
  // risk-state logic below it. Only ever produces a journal entry for a close this
  // app itself opened (a matching ExecutedTrade must exist); a manually opened and
  // closed position has no signal/entry/stop-loss to derive R from, so it's left out
  // rather than guessed.
  if (pair) recordJournalOutcome(pair, deal, accountKey, wasInvalidation);

  // Captured before recordTradeClosed mutates it in place -- the only way to tell
  // "cooldown just tripped on this deal" from "cooldown was already active" below.
  const cooldownUntilBefore = riskState.current(now, equity, accountKey).cooldownUntil;
  riskState.recordTradeClosed(now, equity, deal.profit, config.maxConsecutiveLosses, config.cooldownMinutes, accountKey);

  const dayState = riskState.current(now, equity, accountKey);
  if (cooldownUntilBefore === null && dayState.cooldownUntil !== null) {
    const cooldownNotification = {
      category: "risk_alert" as const,
      title: "JUDE AI — Cooldown active",
      body: `${config.maxConsecutiveLosses} consecutive losses on ${accountKey}. New entries paused for ${config.cooldownMinutes} minutes.`,
    };
    void sendNotification(cooldownNotification).catch((error: unknown) =>
      console.error(`[risk] failed to send cooldown notification for ${accountKey}:`, error)
    );
  }

  if (!dayState.haltedForToday && isDailyLossBreached(dayState.startOfDayEquity, equity, config.maxDailyLossPct)) {
    console.log(
      `[risk] daily_loss trip (closing-deal path): ${accountKey} equity=${equity} startOfDayEquity=${dayState.startOfDayEquity} maxDailyLossPct=${config.maxDailyLossPct}`
    );
    riskState.setHaltedForToday(now, equity, accountKey);
    const haltNotification = {
      category: "risk_alert" as const,
      title: "JUDE AI — Autopilot locked",
      body: `Daily loss limit (${config.maxDailyLossPct}%) reached on ${accountKey}. No new trades until the next trading day.`,
    };
    void sendNotification(haltNotification).catch((error: unknown) =>
      console.error(`[risk] failed to send daily_loss halt notification for ${accountKey}:`, error)
    );
  }
}

/**
 * The actual candle-close processing pipeline -- signal evaluation (SMC + mean-reversion),
 * trend/regime computation, position-risk narration, trade-journal context recording.
 * Extracted out of MarketSyncListener.onCandlesUpdated (which now just maps the SDK's raw
 * candle shape and calls this) so refreshDowngradedPairsOnce below can feed it REST-polled
 * candles through the EXACT same pipeline live ticks use -- one code path, two sources.
 * Hardcoded to "live" throughout (getOpenPositions, fetchRecentCandles) rather than taking
 * an accountKey param: both of this function's callers only ever process live-account data
 * (onCandlesUpdated's own top-of-function guard; the downgraded-pair refresh only ever
 * exists for the account that runs the signal engine -- see this file's own top-of-file
 * comment on why demo never streams candles or generates signals).
 */
async function ingestCandle(pair: Pair, timeframe: Timeframe, candle: Candle): Promise<void> {
  if (!isValidCandle(candle)) {
    console.error(`[market] dropped a ${pair} ${timeframe} candle with no real prices at ${new Date(candle.time).toISOString()}`);
    return;
  }

  // Snapshot the series as it stood before this update: if a new bar just started, this
  // snapshot's last element is the bar that just closed, which is exactly what the signal
  // engine should evaluate (never the forming bar). Also what makes this function safe to
  // call twice for the same bar close (once from a live tick, once from a REST poll that
  // hasn't learned the live path already got there first) -- candleStore.upsert already
  // recorded that bar's time, so the second call's own barJustClosed check reads false and
  // it's a no-op past this point.
  const priorSeries = candleStore.get(pair, timeframe);
  const priorLast = priorSeries[priorSeries.length - 1];
  const barJustClosed = Boolean(priorLast) && candle.time > (priorLast?.time ?? -Infinity);

  candleStore.upsert(pair, timeframe, candle);
  eventBus.publish({ type: "candle", pair, timeframe, candle });

  // Each engine runs only while switched on (signalVisibility.ts's isEngineOn): with
  // AUTOPILOT_SOURCES set to the London breakout alone, SMC, Range and Trend don't run at all.
  if (barJustClosed && SIGNAL_TIMEFRAMES.includes(timeframe) && isEngineOn("smc")) {
    const higherTimeframes = {
      h1: candleStore.get(pair, "1h"),
      h4: candleStore.get(pair, "4h"),
      d1: candleStore.get(pair, "1d"),
    };
    let evaluation = evaluateSignalDualDirection(priorSeries, pair, timeframe, higherTimeframes);
    // M5 entry confirmation -- a voluntarily-added quality gate on top of
    // everything evaluateSignal itself already checks (see m5Confirmation.ts).
    // Only ever runs on the rare candle that would otherwise become a signal, an
    // on-demand REST fetch, never a live subscription (see fetchRecentCandles's
    // own doc comment for why that distinction matters here specifically).
    if (evaluation.status === "signal" && loadExecutionConfig("live").m5ConfirmationEnabled) {
      const m5Candles = await fetchRecentCandles(pair, "5m", M5_CONFIRMATION_BARS, dataAccountKey());
      if (!confirmsDirection(m5Candles, evaluation.signal.direction)) {
        evaluation = { status: "no_trade", reason: { code: "m5_not_confirmed", impliedDirection: evaluation.signal.direction } };
      }
    }
    const time = Date.now();
    // Same emaTrendDirection call signalEngine.ts's own hard trend-agreement gate
    // already makes on these exact series -- recomputed here (cheap: two EMAs over
    // <=300 candles) so the dashboard can show D1/H4/H1 bias for every update, not
    // just the ones a signal happens to fire or get blocked on for that reason.
    const trends = {
      d1: emaTrendDirection(higherTimeframes.d1),
      h4: emaTrendDirection(higherTimeframes.h4),
      h1: emaTrendDirection(higherTimeframes.h1),
      d1Gap: emaTrendGapPct(higherTimeframes.d1),
      h4Gap: emaTrendGapPct(higherTimeframes.h4),
      h1Gap: emaTrendGapPct(higherTimeframes.h1),
    };
    // Computed independently of evaluateSignal (see marketRegime.ts's own doc
    // comment) -- reuses the exact same closed-candle series and news check, never
    // gates or alters `evaluation` itself, just explains the backdrop it happened
    // against.
    const lastClosed = priorSeries[priorSeries.length - 1];
    const regime = detectMarketRegime(priorSeries, calculateAdx(priorSeries), calculateAtr(priorSeries), checkNews(pair, lastClosed.time));
    predictionStore.set(pair, timeframe, { pair, timeframe, source: "smc", evaluation, time, regime, trends });
    eventBus.publish({ type: "prediction", pair, timeframe, source: "smc", evaluation, time, regime, trends });
    void logEvaluation(pair, timeframe, "smc", evaluation, time);

    // Position-risk narration -- only on the freshest timeframe (15m), so this
    // doesn't fire the same check three times per candle-close cascade (15m/30m/1h
    // can all close together on some minute boundaries). Purely additive: narrates
    // via a new event + notification, never touches sizing, stop loss, or execution
    // (see positionRiskNarration.ts's own doc comment).
    if (timeframe === "15m") {
      // Computed once per candle-close, not per position -- every position reaching
      // this loop already shares this same `pair` (filtered just below), so the
      // duration-stats read (a full tradeJournal.live() scan) never needs repeating for
      // however many positions happen to be open on it.
      const durationStats = computeDurationStats(tradeJournal.live(), { pair }, DEFAULT_DURATION_MIN_SAMPLES);

      for (const position of getOpenPositions("live")) {
        if (position.pair !== pair) continue;
        // A breakout trade is judged by its own stop and target, not by SMC's setup or the
        // trend: these warnings would only tempt an early close the honest backtest never made.
        const ownTrade = positionStore.all().find((t) => t.brokerPositionId === position.id);
        if (ownTrade?.signalId.startsWith(BREAKOUT_SIGNAL_ID_PREFIX)) continue;

        // Duration-caution push notification -- independent of the risk-level
        // assessment below (a different signal entirely: how long this has been
        // open vs. how long losses on this pair typically take to hit stop, not
        // market regime/trend alignment), so it must not be skipped by that
        // assessment's own early-continue further down. getOpenPositions itself
        // never carries openedAt (a raw broker read, see OpenPosition's own doc
        // comment) -- enriched here the same way /api/positions's own route does,
        // via positionStore's real fill-time record.
        const openedAt = positionStore.openedAtForBrokerPosition(position.id);
        const runningLong = isRunningLongForALoss({ ...position, openedAt }, durationStats, time);
        const wasRunningLong = getLastDurationCaution(position.id) ?? false;
        setLastDurationCaution(position.id, runningLong);
        if (runningLong && !wasRunningLong) {
          void sendNotification({
            category: "risk_alert",
            title: `JUDE AI — Running long: ${position.pair}`,
            body: `This ${position.direction === "long" ? "BUY" : "SELL"} has been open longer than 75% of past losses on ${position.pair} took to hit stop -- worth a manual look.`,
            data: { positionId: position.id, pair: position.pair },
          });
        }

        const assessment = assessPositionRisk(position.direction, regime, trends);
        const previousLevel = getLastPositionRiskLevel(position.id);
        setLastPositionRiskLevel(position.id, assessment.level);

        // A second, more precise read alongside the HTF-based assessment above -- see
        // assessSetupValidity's own doc comment. Only possible for a position this app
        // itself placed (needs the original timeframe to re-check the right series) and
        // only when that timeframe's candle history is actually available right now.
        const positionTimeframe = positionStore.timeframeForBrokerPosition(position.id);
        let setup: SetupValidity | null = null;
        if (positionTimeframe) {
          const positionSeries = candleStore.get(pair, positionTimeframe).slice(0, -1);
          if (positionSeries.length > 0) {
            const ownEvaluation = evaluateSpecificDirection(positionSeries, pair, positionTimeframe, higherTimeframes, position.direction);
            const opposingEvaluation = evaluateSpecificDirection(
              positionSeries,
              pair,
              positionTimeframe,
              higherTimeframes,
              position.direction === "long" ? "short" : "long"
            );
            const signalId = positionStore.signalIdForBrokerPosition(position.id);
            const originalConfidence = signalId ? tradeJournal.getPendingContext(signalId)?.confidence : undefined;
            setup = assessSetupValidity(ownEvaluation, opposingEvaluation.status === "signal", originalConfidence);
          }
        }
        const previousSetupStatus = getLastSetupStatus(position.id);
        if (setup) setLastSetupStatus(position.id, setup.status);

        const levelChanged = previousLevel !== assessment.level;
        const setupChanged = setup !== null && previousSetupStatus !== setup.status;
        if (!levelChanged && !setupChanged) continue; // no real change -- see positionRiskStore.ts

        eventBus.publish({
          type: "position_risk",
          positionId: position.id,
          pair: position.pair,
          direction: position.direction,
          level: assessment.level,
          reason: assessment.reason,
          setup,
          time,
        });

        if (levelChanged) {
          if (assessment.level !== "aligned") {
            void sendNotification({
              category: "risk_alert",
              title: assessment.level === "warning" ? `🛑 STOP BAD TRADE: ${position.pair}` : `JUDE AI — Caution: ${position.pair}`,
              body: assessment.reason,
              data: { positionId: position.id, pair: position.pair },
            });
          } else if (previousLevel !== undefined) {
            // The other half of a real user request: not just "something's wrong" but
            // "tell me the moment it's not wrong anymore". previousLevel !== undefined
            // excludes a position's very first assessment (nothing to have cleared from
            // yet) -- only a genuine caution/warning -> aligned transition notifies.
            void sendNotification({
              category: "risk_alert",
              title: `JUDE AI — Cleared: ${position.pair}`,
              body: `The ${previousLevel} on your ${position.direction === "long" ? "BUY" : "SELL"} position has cleared -- market conditions are aligned again.`,
              data: { positionId: position.id, pair: position.pair },
            });
          }
        }

        // Independent of the HTF-based notification above -- a setup can invalidate (or
        // recover) without the broad regime/trend `level` changing at all, and vice
        // versa. previousSetupStatus !== undefined excludes the first-ever read for this
        // position (nothing to have changed FROM yet).
        if (setupChanged && setup && previousSetupStatus !== undefined) {
          const sideLabel = position.direction === "long" ? "BUY" : "SELL";
          const SETUP_TITLE: Record<SetupValidity["status"], string> = {
            invalidated: setup.opposingSignal ? `🛑 STOP BAD TRADE: ${position.pair}` : `JUDE AI — Setup invalidated: ${position.pair}`,
            weakened: `JUDE AI — Setup weakening: ${position.pair}`,
            holding: `JUDE AI — Setup holding again: ${position.pair}`,
          };
          void sendNotification({
            category: "risk_alert",
            title: SETUP_TITLE[setup.status],
            body: setup.status === "holding" ? `The ${sideLabel} setup on ${position.pair} independently qualifies again.` : setup.reason,
            data: { positionId: position.id, pair: position.pair },
          });
        }
      }
    }

    if (evaluation.status === "signal") {
      publishSignal(evaluation.signal);
      // Snapshot the decision context now, while it's still real -- signalStore
      // itself prunes after 4 hours (far shorter than a trade can stay open), which
      // is exactly why the trade journal can't just read it back from there later.
      const signal = evaluation.signal;
      tradeJournal.recordSignalContext({
        signalId: signal.id,
        pair: signal.pair,
        timeframe: signal.timeframe,
        direction: signal.direction,
        regime,
        setupQuality: scoreSetupQuality(signal, regime),
        confidence: signal.confidence,
        signerBDirection: signal.signerBDirection,
        signerBConfidence: signal.signerBConfidence,
        adx: signal.adx,
        rsi: signal.rsi,
        newsStatus: signal.newsStatus,
        session: signal.session,
        createdAt: signal.createdAt,
        confluences: signal.confluences,
        source: signal.source,
      });
    }
  }

  // rangeEngine.ts's mean-reversion engine, evaluated independently alongside SMC
  // on the exact same closed candle -- 15m only for now (see rangeEngine.ts's own
  // doc comment). No M5 confirmation gate, no trade-journal setup-quality scoring
  // (scoreSetupQuality is SMC-shaped -- e.g. it rewards a "strong_uptrend"/
  // "strong_downtrend" regime, the opposite of what this engine wants, so applying
  // it here would produce a meaningless score, not a real one -- SignalContext.
  // setupQuality is left undefined below for exactly this reason). Decision context
  // IS still recorded (source: "mean_reversion"), same as the SMC block above -- this
  // is what makes getPerformanceBreakdown's "source" dimension (SMC vs. range engine
  // performance, compared head to head) and getConfidenceCalibration/
  // getSignerBCalibration possible for range-engine trades at all; before this they
  // closed into the journal with context: null, same as a context-less TradingView
  // entry, and were invisible to every context-based breakdown.
  if (barJustClosed && timeframe === "15m" && isEngineOn("mean_reversion")) {
    const rangeEvaluation = evaluateRangeSignal(priorSeries, pair, timeframe);
    const rangeTime = Date.now();
    const rangeLastClosed = priorSeries[priorSeries.length - 1];
    const rangeRegime = detectMarketRegime(priorSeries, calculateAdx(priorSeries), calculateAtr(priorSeries), checkNews(pair, rangeLastClosed.time));
    const rangeTrends = {
      d1: emaTrendDirection(candleStore.get(pair, "1d")),
      h4: emaTrendDirection(candleStore.get(pair, "4h")),
      h1: emaTrendDirection(candleStore.get(pair, "1h")),
      d1Gap: emaTrendGapPct(candleStore.get(pair, "1d")),
      h4Gap: emaTrendGapPct(candleStore.get(pair, "4h")),
      h1Gap: emaTrendGapPct(candleStore.get(pair, "1h")),
    };
    predictionStore.set(pair, timeframe, {
      pair,
      timeframe,
      source: "mean_reversion",
      evaluation: rangeEvaluation,
      time: rangeTime,
      regime: rangeRegime,
      trends: rangeTrends,
    });
    eventBus.publish({
      type: "prediction",
      pair,
      timeframe,
      source: "mean_reversion",
      evaluation: rangeEvaluation,
      time: rangeTime,
      regime: rangeRegime,
      trends: rangeTrends,
    });
    void logEvaluation(pair, timeframe, "mean_reversion", rangeEvaluation, rangeTime);
    if (rangeEvaluation.status === "signal") {
      publishSignal(rangeEvaluation.signal);
      const rangeSignal = rangeEvaluation.signal;
      tradeJournal.recordSignalContext({
        signalId: rangeSignal.id,
        pair: rangeSignal.pair,
        timeframe: rangeSignal.timeframe,
        direction: rangeSignal.direction,
        regime: rangeRegime,
        confidence: rangeSignal.confidence,
        signerBDirection: rangeSignal.signerBDirection,
        signerBConfidence: rangeSignal.signerBConfidence,
        adx: rangeSignal.adx,
        rsi: rangeSignal.rsi,
        newsStatus: rangeSignal.newsStatus,
        session: rangeSignal.session,
        createdAt: rangeSignal.createdAt,
        confluences: rangeSignal.confluences,
        source: rangeSignal.source,
      });
    }
  }

  // trendContinuationEngine.ts's trend-continuation engine, evaluated independently
  // alongside SMC and Range Engine on the exact same closed candle -- 15m only, matching
  // the exact timeframe its own backtest validation ran on (see that file's doc
  // comment). Reuses `higherTimeframes` computed above for SMC's own evaluation --
  // same real h1/h4/d1 series, no separate fetch. Same scoreSetupQuality-is-SMC-shaped
  // reasoning as Range Engine's own block above means setupQuality is left undefined
  // here too.
  if (barJustClosed && timeframe === "15m" && isEngineOn("trend_continuation")) {
    // Out of scope here (declared inside the SMC-only `if` block above) -- recomputed
    // fresh from the same real candleStore series, never a separate fetch.
    const trendHigherTimeframes = { h1: candleStore.get(pair, "1h"), h4: candleStore.get(pair, "4h"), d1: candleStore.get(pair, "1d") };
    const trendEvaluation = evaluateTrendContinuation(priorSeries, pair, timeframe, trendHigherTimeframes);
    const trendTime = Date.now();
    const trendLastClosed = priorSeries[priorSeries.length - 1];
    const trendRegime = detectMarketRegime(priorSeries, calculateAdx(priorSeries), calculateAtr(priorSeries), checkNews(pair, trendLastClosed.time));
    const trendTrends = {
      d1: emaTrendDirection(candleStore.get(pair, "1d")),
      h4: emaTrendDirection(candleStore.get(pair, "4h")),
      h1: emaTrendDirection(candleStore.get(pair, "1h")),
      d1Gap: emaTrendGapPct(candleStore.get(pair, "1d")),
      h4Gap: emaTrendGapPct(candleStore.get(pair, "4h")),
      h1Gap: emaTrendGapPct(candleStore.get(pair, "1h")),
    };
    predictionStore.set(pair, timeframe, {
      pair,
      timeframe,
      source: "trend_continuation",
      evaluation: trendEvaluation,
      time: trendTime,
      regime: trendRegime,
      trends: trendTrends,
    });
    eventBus.publish({
      type: "prediction",
      pair,
      timeframe,
      source: "trend_continuation",
      evaluation: trendEvaluation,
      time: trendTime,
      regime: trendRegime,
      trends: trendTrends,
    });
    void logEvaluation(pair, timeframe, "trend_continuation", trendEvaluation, trendTime);
    if (trendEvaluation.status === "signal") {
      publishSignal(trendEvaluation.signal);
      const trendSignal = trendEvaluation.signal;
      tradeJournal.recordSignalContext({
        signalId: trendSignal.id,
        pair: trendSignal.pair,
        timeframe: trendSignal.timeframe,
        direction: trendSignal.direction,
        regime: trendRegime,
        confidence: trendSignal.confidence,
        signerBDirection: trendSignal.signerBDirection,
        signerBConfidence: trendSignal.signerBConfidence,
        adx: trendSignal.adx,
        rsi: trendSignal.rsi,
        newsStatus: trendSignal.newsStatus,
        session: trendSignal.session,
        createdAt: trendSignal.createdAt,
        confluences: trendSignal.confluences,
        source: trendSignal.source,
      });
    }
  }
}

const DOWNGRADED_REFRESH_INTERVAL_MS = 60_000;
const FAST_POLL_INTERVAL_MS = 4_000;
// A real production bug (2026-09-01): a fixed count of 5 assumed this poll is normally
// only ever a bar or two behind, which is true for a single short downgrade but silently
// truncated the catch-up to the last 5 bars regardless of how far behind candleStore
// actually was -- a symbol repeatedly downgraded/circuit-blocked for hours left a
// permanent, never-filled hole in the middle of its candle history (visible on the
// dashboard chart as a gap), because every later poll only ever looked 5 bars back from
// "now", never far enough to reach the actual last-known bar. Replaced with
// barsNeededFor below, which sizes the request off the REAL elapsed gap. Capped at 500
// (comfortably days of 15m bars) purely as a sanity bound against a runaway request, not
// a value expected to be hit in practice.
const DOWNGRADED_REFRESH_MAX_BARS = 500;
const DOWNGRADED_REFRESH_MIN_BARS = 5;

function barsNeededFor(timeframe: Timeframe, lastKnownTime: number): number {
  if (!Number.isFinite(lastKnownTime)) return DOWNGRADED_REFRESH_MAX_BARS;
  const elapsedMs = Date.now() - lastKnownTime;
  const bars = Math.ceil(elapsedMs / TIMEFRAME_MS[timeframe]) + 1; // +1 margin for boundary rounding
  return Math.min(DOWNGRADED_REFRESH_MAX_BARS, Math.max(DOWNGRADED_REFRESH_MIN_BARS, bars));
}

/**
 * Keeps the signal engine running for a pair even while its live candle subscription is
 * down -- a real gap identified in production (2026-09-01): once onSubscriptionDowngraded
 * fires (or the circuit breaker above is open), that pair stops receiving live candle
 * ticks entirely, so onCandlesUpdated never runs for it and no signal can fire, potentially
 * for as long as CIRCUIT_COOLDOWN_MS. This polls the SAME REST endpoint
 * higherTimeframeRefresh.ts already uses, but only for pairs currently in downgradedPairs
 * and only for SIGNAL_TIMEFRAMES (15m/30m/1h -- the ones a signal actually evaluates on;
 * 4h/1d are already covered unconditionally by higherTimeframeRefresh regardless of
 * subscription state). Uses getHistoricalCandles, a completely different rate-limit
 * dimension from subscribeToMarketData (the one actually storming) -- polling this doesn't
 * add any load to the budget that's already in trouble. Every fresh candle found gets
 * fed through the exact same ingestCandle pipeline live ticks use, so a signal born from a
 * REST-polled candle is indistinguishable downstream from one born off a live tick.
 */
async function refreshPairTimeframeFromRest(account: HistoricalCandleSource, pair: Pair, timeframe: Timeframe, logLabel: string): Promise<void> {
  try {
    const known = candleStore.get(pair, timeframe);
    const lastKnownTime = known[known.length - 1]?.time ?? -Infinity;
    const barCount = barsNeededFor(timeframe, lastKnownTime);
    const raw = await limitedGetHistoricalCandles(account, brokerSymbol(pair), timeframe, new Date(), barCount, timeframe === "1h" ? "normal" : "high");
    const fresh = raw
      .map((c): Candle => ({ time: c.time.getTime(), open: c.open, high: c.high, low: c.low, close: c.close, tickVolume: c.tickVolume }))
      // >= , not > : a real production bug (2026-09-01) -- the live tick stream can
      // lose its subscription mid-bar, freezing whatever partial/single-tick OHLC it
      // had captured so far as that bar's permanent value in candleStore. A strict
      // "> lastKnownTime" filter here skips exactly that boundary bar forever (it's
      // not NEWER than what's already stored, just wrong), so the chart kept showing
      // a visibly broken flat/degenerate candle at the exact downgrade moment even
      // after everything past it recovered normally. Re-including it lets
      // candleStore.upsert (which already replaces same-timestamp entries, see its
      // own doc comment) correct it with the broker's authoritative final OHLC.
      // ingestCandle's own barJustClosed check (candle.time > priorLast.time) still
      // reads false for this exact bar, so this corrects the DATA without
      // re-triggering a second signal evaluation for a bar that already had one.
      .filter((c) => c.time >= lastKnownTime)
      .sort((a, b) => a.time - b.time);
    // Sequential, oldest-first -- if more than one bar closed since the last poll,
    // each must be evaluated in the order it actually happened, not concurrently.
    for (const candle of fresh) {
      await ingestCandle(pair, timeframe, candle);
    }
  } catch (error) {
    console.error(`[market] ${logLabel} REST refresh failed for ${pair} ${timeframe} (will retry next cycle):`, error);
  }
}

async function refreshDowngradedPairsOnce(account: HistoricalCandleSource): Promise<void> {
  // REDUCED_CANDLE_PAIRS never stream 15m/30m at all, so they get the same per-minute REST
  // poll a downgraded pair does -- otherwise only the much slower stale-pair safety net
  // (2+ bars old) would ever feed them, and their signals would fire a bar or two late.
  // Their 1h still streams, so it's skipped unless the pair is genuinely downgraded too.
  for (const pair of new Set<Pair>([...downgradedPairs, ...REDUCED_CANDLE_PAIRS])) {
    for (const timeframe of SIGNAL_TIMEFRAMES) {
      if (!downgradedPairs.has(pair) && timeframe === "1h") continue;
      await refreshPairTimeframeFromRest(account, pair, timeframe, "downgraded-pair");
    }
  }
}

// A real, confirmed gap (2026-09-07): a symbol's live subscription can go silently dead
// -- subscribeToMarketData returns success, no onSubscriptionDowngraded event ever fires,
// yet no real ticks/candles arrive either -- so the pair never enters downgradedPairs and
// never gets the REST fallback above. USOIL sat frozen for over an hour this way while
// the account's own connection status read "live" the whole time (confirmed directly:
// getConnectionStatus healthy, dashboard showing "MT5 LIVE", yet USOIL's own watchlist
// price never moved). This is a slower, unconditional safety net across EVERY live pair
// (not just ones flagged downgraded) that only ever does real work when a pair has
// actually gone stale -- same staleness definition pairAnalysisJob.ts's own market_data
// stage gate uses, so "Check a Pair" and this backstop agree on what "stale" means.
//
// Checked every minute since 2026-10-27 (was every 5): the check itself is an in-memory
// read, and a stale 15m series could sit unrepaired for up to 5 extra minutes -- long
// enough to miss a candle-close evaluation. A pair/timeframe whose REST refresh leaves it
// STILL stale (e.g. gold/silver/oil's daily trading break, where there's genuinely no new
// bar to fetch) backs off for STALE_LIVE_RETRY_BACKOFF_MS, so a normal market pause can't
// turn into a REST call every minute.
const STALE_LIVE_REFRESH_INTERVAL_MS = 60_000;
const STALE_LIVE_RETRY_BACKOFF_MS = 5 * 60_000;
const STALE_LIVE_BAR_MULTIPLE = 2;
// Real false alarm (2026-11-02): a REST-polled series only learns of the new bar on its
// next once-a-minute poll, so healthy pairs read stale for up to a minute at every close.
const STALE_POLL_GRACE_MS = 90_000;
const staleRefreshBackoffUntil = new Map<string, number>();

// Real, confirmed gap (2026-09-09): this checked the raw LAST candle in the store, which
// can be the still-forming current bar -- its `time` field is that bar's OPEN time, which
// stays "recent" purely because a new bar hasn't started yet, even while the subscription
// feeding it has gone completely silent (no real ticks arriving to actually update it).
// That let a genuinely dead GBP/USD subscription hide from this safety net for up to an
// extra bar's worth of time: pairAnalysisJob.ts's own market_data stage (which checks the
// last CLOSED candle, dropping the forming one) correctly reported STALE MARKET DATA on
// "Check a Pair" while this backstop -- checking the wrong candle -- kept reporting fresh
// and never refreshed it. Now checks the same last-CLOSED candle pairAnalysisJob.ts does,
// so the two can never disagree about what counts as stale again.
export function isPairTimeframeStale(pair: Pair, timeframe: Timeframe): boolean {
  const closedSeries = candleStore.get(pair, timeframe).slice(0, -1);
  const lastClosed = closedSeries[closedSeries.length - 1];
  if (!lastClosed) return true;
  return Date.now() - lastClosed.time > TIMEFRAME_MS[timeframe] * STALE_LIVE_BAR_MULTIPLE + STALE_POLL_GRACE_MS;
}

/**
 * The one manual, on-demand repair maintenanceCheck.ts's Safe Repair mode is allowed to
 * trigger for stale market data -- exactly the same REST refresh the periodic safety net
 * already runs automatically, just callable immediately instead of waiting for the next
 * STALE_LIVE_REFRESH_INTERVAL_MS tick. Never places an order, never touches config --
 * purely fetches fresh candles and feeds them through the same ingestCandle path a live
 * tick would use. Re-checks isPairTimeframeStale after the refresh so the caller gets a
 * real, verified before/after answer, not just "we tried". Fails closed (returns false)
 * if this account has no live connection/account object at all.
 */
export async function repairStaleMarketData(pair: Pair, timeframe: Timeframe, accountKey: AccountKey = dataAccountKey()): Promise<{ success: boolean; stillStale: boolean }> {
  const account = candleSourceFor(accountKey);
  if (!account) return { success: false, stillStale: isPairTimeframeStale(pair, timeframe) };
  await refreshPairTimeframeFromRest(account, pair, timeframe, "maintenance-repair");
  const stillStale = isPairTimeframeStale(pair, timeframe);
  return { success: !stillStale, stillStale };
}

/**
 * Fills holes in the middle of a pair's candle history by re-fetching the last `bars` bars and adding
 * only the ones the store is missing (candleBackfill.ts). The REST refreshers only ever fetch from the
 * newest stored bar forward, so a hole left by a disconnect or a rate-limit storm stayed forever --
 * and the London range needs the overnight bars. Adds data only: existing bars are never replaced, no
 * evaluation is triggered (the bars are old), no order is placed. Fails closed: returns ok:false with
 * nothing changed when there is no data account or the fetch fails. Queued behind the account-wide
 * request limit like every other historical call.
 */
export async function backfillCandleGaps(pair: Pair, timeframe: Timeframe, bars = 120, accountKey: AccountKey = dataAccountKey()): Promise<{ ok: boolean; filled: number }> {
  const account = candleSourceFor(accountKey);
  if (!account) return { ok: false, filled: 0 };
  try {
    const raw = await limitedGetHistoricalCandles(account, brokerSymbol(pair), timeframe, new Date(), bars, "high");
    const fetched = raw.map((c): Candle => ({ time: c.time.getTime(), open: c.open, high: c.high, low: c.low, close: c.close, tickVolume: c.tickVolume }));
    const missing = candlesToBackfill(candleStore.get(pair, timeframe), fetched, Date.now(), TIMEFRAME_MS[timeframe]);
    for (const candle of missing) candleStore.upsert(pair, timeframe, candle);
    if (missing.length > 0) console.log(`[market] backfilled ${missing.length} missing ${timeframe} candle(s) for ${pair}`);
    return { ok: true, filled: missing.length };
  } catch (error) {
    console.error(`[market] candle backfill failed for ${pair} ${timeframe}:`, error);
    return { ok: false, filled: 0 };
  }
}

async function refreshStaleLivePairsOnce(account: HistoricalCandleSource): Promise<void> {
  for (const pair of PAIRS) {
    for (const timeframe of SIGNAL_TIMEFRAMES) {
      const key = `${pair}|${timeframe}`;
      if (!isPairTimeframeStale(pair, timeframe)) {
        staleRefreshBackoffUntil.delete(key);
        continue;
      }
      if ((staleRefreshBackoffUntil.get(key) ?? 0) > Date.now()) continue;
      console.error(`[market] ${pair} ${timeframe} went stale with no downgrade event -- REST-refreshing as a safety net`);
      await refreshPairTimeframeFromRest(account, pair, timeframe, "stale-live-pair");
      if (isPairTimeframeStale(pair, timeframe)) staleRefreshBackoffUntil.set(key, Date.now() + STALE_LIVE_RETRY_BACKOFF_MS);
    }
  }
}

const downgradedRefreshStateKey = Symbol.for("forex-ai.metaApiConnection.downgradedRefreshState");
type GlobalWithDowngradedRefreshState = typeof globalThis & { [downgradedRefreshStateKey]?: { account: HistoricalCandleSource | null; intervalStarted: boolean } };
const gDowngradedRefreshState = globalThis as GlobalWithDowngradedRefreshState;
const downgradedRefreshState: { account: HistoricalCandleSource | null; intervalStarted: boolean } =
  gDowngradedRefreshState[downgradedRefreshStateKey] ?? (gDowngradedRefreshState[downgradedRefreshStateKey] = { account: null, intervalStarted: false });

/** Same idempotent, always-refresh-the-account-reference pattern as
 * startHigherTimeframeRefresh -- see that function's own doc comment. Only ever polls
 * when downgradedPairs is non-empty, which is the overwhelmingly common case (nothing to
 * do), so this interval firing every minute is normally a single Set.size check and
 * nothing else. */
function startDowngradedCandleRefresh(account: HistoricalCandleSource): void {
  downgradedRefreshState.account = account;
  if (downgradedRefreshState.intervalStarted) return;
  downgradedRefreshState.intervalStarted = true;
  let running = false;
  setInterval(() => {
    // Skip the tick while the previous pass is still going: on a slow/erroring broker a
    // pass (8+ sequential requests) outlasts the 60s timer, and stacking passes only
    // deepens the rate-limit storm that made it slow.
    if (running) return;
    if (downgradedRefreshState.account && (downgradedPairs.size > 0 || REDUCED_CANDLE_PAIRS.size > 0)) {
      running = true;
      void refreshDowngradedPairsOnce(downgradedRefreshState.account).finally(() => {
        running = false;
      });
    }
  }, DOWNGRADED_REFRESH_INTERVAL_MS);
  // Fast poll for the breakout bar (breakoutBarPoll.ts): the pairs fed only by REST get the just-closed 15m
  // bar within seconds of the close instead of up to a minute later, while a breakout window is open.
  let fastRunning = false;
  setInterval(() => {
    const account = downgradedRefreshState.account;
    if (!account || fastRunning) return;
    const now = Date.now();
    const due = Array.from(new Set<Pair>([...downgradedPairs, ...REDUCED_CANDLE_PAIRS])).filter(
      (pair) => !AUTO_EXECUTION_EXCLUDED_PAIRS.has(pair) && fastPollDue(now, candleStore.get(pair, "15m").at(-1)?.time)
    );
    if (due.length === 0) return;
    fastRunning = true;
    void Promise.all(due.map((pair) => refreshPairTimeframeFromRest(account, pair, "15m", "breakout-fast"))).finally(() => {
      fastRunning = false;
    });
  }, FAST_POLL_INTERVAL_MS);
}

const staleLiveRefreshStateKey = Symbol.for("forex-ai.metaApiConnection.staleLiveRefreshState");
type GlobalWithStaleLiveRefreshState = typeof globalThis & { [staleLiveRefreshStateKey]?: { account: HistoricalCandleSource | null; intervalStarted: boolean } };
const gStaleLiveRefreshState = globalThis as GlobalWithStaleLiveRefreshState;
const staleLiveRefreshState: { account: HistoricalCandleSource | null; intervalStarted: boolean } =
  gStaleLiveRefreshState[staleLiveRefreshStateKey] ?? (gStaleLiveRefreshState[staleLiveRefreshStateKey] = { account: null, intervalStarted: false });

/** Same idempotent, always-refresh-the-account-reference pattern as
 * startDowngradedCandleRefresh -- see refreshStaleLivePairsOnce's own doc comment for why
 * this exists as a SEPARATE pass over every PAIR rather than folding
 * into that one: downgradedPairs is a targeted fast-response list for a known failure
 * mode (an explicit downgrade event), while this is a cheap backstop for the failure mode
 * that has no event to key off of at all (now every minute, with a per-series backoff --
 * see STALE_LIVE_REFRESH_INTERVAL_MS). */
function startStaleLiveCandleRefresh(account: HistoricalCandleSource): void {
  staleLiveRefreshState.account = account;
  if (staleLiveRefreshState.intervalStarted) return;
  staleLiveRefreshState.intervalStarted = true;
  let running = false;
  setInterval(() => {
    if (running || !staleLiveRefreshState.account) return;
    running = true;
    void refreshStaleLivePairsOnce(staleLiveRefreshState.account).finally(() => {
      running = false;
    });
  }, STALE_LIVE_REFRESH_INTERVAL_MS);
}

/** Checked before the broker's own deal.reason mapping -- an API-initiated invalidation
 * close (see positionInvalidation.ts) reads to MetaApi as an ordinary client-side close
 * (DEAL_REASON_CLIENT/EXPERT), indistinguishable from a genuine manual close by reason
 * alone. `wasInvalidation` is the one shared read of invalidationMarker.ts's short-lived
 * mark (see onDealAdded's own comment on why it can't be read again here). */
function journalCloseReasonFor(deal: ClosedDealEvent, wasInvalidation: boolean): JournalCloseReason {
  if (wasInvalidation) return "invalidation";
  if (deal.reason === "DEAL_REASON_SL") return "stop_loss";
  if (deal.reason === "DEAL_REASON_TP") return "take_profit";
  if (deal.reason === "DEAL_REASON_CLIENT" || deal.reason === "DEAL_REASON_MOBILE" || deal.reason === "DEAL_REASON_WEB" || deal.reason === "DEAL_REASON_EXPERT") {
    return "manual";
  }
  return "other";
}

/** Joins a closing deal back to the ExecutedTrade this app itself opened (via
 * positionStore's brokerPositionId <-> signalId link), then hands the real entry/
 * stop-loss/lots off to tradeJournal.recordOutcome for its own R-multiple math --
 * never recomputed here, so there's only one place that math lives. */
function recordJournalOutcome(pair: Pair, deal: ClosedDealEvent, accountKey: AccountKey, wasInvalidation: boolean): void {
  if (deal.positionId === undefined || deal.price === undefined) return;
  const trade = positionStore.all().find((t) => t.account === accountKey && t.brokerPositionId === deal.positionId);
  if (!trade) return;

  const entry = tradeJournal.recordOutcome({
    dealId: String(deal.id),
    signalId: trade.signalId,
    account: accountKey,
    pair,
    direction: trade.direction,
    entryPrice: trade.filledEntry ?? trade.requestedEntry,
    stopLoss: trade.stopLoss,
    lots: trade.requestedLots,
    contractSize: getSymbolSpecification(pair, accountKey)?.contractSize,
    exitPrice: deal.price,
    profit: deal.profit,
    reason: journalCloseReasonFor(deal, wasInvalidation),
    closedAt: deal.time.getTime(),
  });

  checkCalibrationMilestone();

  // Only for a real engine's own signal (never a synthetic manual_test order, which
  // has no real setup to retrospect on) -- see generateTradeRetrospective's own doc
  // comment on why this is fire-and-forget and can never affect execution/risk/the
  // journal entry itself (already durably recorded above).
  if (entry.context?.source === "smc" || entry.context?.source === "mean_reversion") {
    void generateTradeRetrospective(entry).catch((error: unknown) => {
      console.error(`[metaapi] trade retrospective generation failed for deal ${deal.id}:`, error);
    });
  }
}

// Thin orchestration wrapper -- the actual milestone logic is pure and tested (see
// tradeJournal.ts's calibrationMilestoneNotifications), this just supplies the real data
// and fires the notification, on the operator's own explicit "wait for real data"
// decision so that wait has visible progress instead of requiring a manual Settings check.
function checkCalibrationMilestone(): void {
  // The tiers it counts are SMC's; nothing to report while SMC is off.
  if (!isEngineOn("smc")) return;
  const minSamples = defaultCalibrationMinSamples();
  const buckets = getConfidenceCalibration(tradeJournal.live(), minSamples);
  for (const notification of calibrationMilestoneNotifications(buckets, minSamples)) {
    void sendNotification({ category: "calibration_update", title: notification.title, body: notification.body });
  }
}

function closedPositionNotification(pair: Pair, deal: ClosedDealEvent, accountKey: AccountKey, wasInvalidation: boolean) {
  const outcome = deal.profit >= 0 ? "Profit" : "Loss";
  // wasInvalidation takes priority over the broker's own deal.reason -- see
  // positionInvalidation.ts's own flow: an opposite signal fires, closes this losing
  // position, and (via the exact same event) opens the new, opposite-direction one --
  // the single most important kind of close to recognize at a glance, and otherwise
  // indistinguishable from an ordinary manual close (MetaApi reports both the same way).
  const reasonLabel = wasInvalidation
    ? "Reversed — opposite signal fired"
    : deal.reason === "DEAL_REASON_SL"
      ? "Stop loss hit"
      : deal.reason === "DEAL_REASON_TP"
        ? "Take profit hit"
        : "Position closed";
  return {
    category: "trade_closed" as const,
    title: `JUDE AI — ${reasonLabel}: ${pair}`,
    body: `${outcome} ${deal.profit >= 0 ? "+" : ""}${deal.profit.toFixed(2)} on ${accountKey}`,
    data: { pair, profit: deal.profit, reason: deal.reason },
  };
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}

const ACCOUNT_ENV_VARS: Record<AccountKey, { token: string; accountId: string }> = {
  live: { token: "METAAPI_TOKEN", accountId: "METAAPI_ACCOUNT_ID" },
  demo: { token: "METAAPI_DEMO_TOKEN", accountId: "METAAPI_DEMO_ACCOUNT_ID" },
};

/** Env-var presence only — no SDK call. Used to fail closed (reject a DEMO-mode switch,
 * or a demo auto-execution attempt) before ever assuming a demo connection exists. */
export function isAccountConfigured(accountKey: AccountKey): boolean {
  if (usesMt5Bridge(accountKey)) return isBridgeConfigured(accountKey);
  const vars = ACCOUNT_ENV_VARS[accountKey];
  return Boolean(process.env[vars.token] && process.env[vars.accountId]);
}

// One connection per account, read by the broker accessors below. This is the only
// module allowed to hold a reference to the SDK connection — everything else (execution
// engine, risk manager, API routes) goes through the narrow functions here. globalThis-
// keyed for the same reason every store in this app is (see priceStore.ts) — a plain
// module-level variable here isn't reliably shared across Next.js's route-handler and
// instrumentation module instances, which previously (before this was globalThis-keyed)
// silently made every accessor below think there was no connection even while data was
// streaming fine through the (correctly globalThis-keyed) priceStore/candleStore.
interface ConnectionState {
  connection: StreamingMetaApiConnectionInstance | null;
  // Real, confirmed gap (2026-09-16): `connection` above is only ever set once a
  // connect() attempt fully succeeds (see the end of connect() below) -- but an attempt
  // stuck mid-flight, still awaiting connection.waitSynchronized() itself (BEFORE any of
  // the subscribe/unsubscribe loop's own isSuperseded() checks even run), was invisible
  // to forceReconnect(): `stale = state.connection` read null, so its own `if (stale)`
  // cleanup was skipped entirely, and the orphaned streaming connection was never
  // close()'d. Watched happen for real against a brand-new Deriv account (729 symbols,
  // presumably a slower first sync than usual) -- the watchdog kept forceReconnect-ing
  // every ~3 minutes, each time leaking another concurrent streaming connection to the
  // SAME account instead of replacing the last one, compounding rather than clearing
  // whatever was making it slow in the first place, all the way up to a full process
  // restart, which then repeated the exact same cycle. Same failure SHAPE as the
  // 2026-08-30 incident documented on connectGeneration below, one stage earlier in the
  // same function. This field exists so forceReconnect can find and close ANY in-flight
  // connection object, not just one that already finished syncing.
  pendingConnection: StreamingMetaApiConnectionInstance | null;
  lastUpdateAt: number | null;
  // The account ENTITY (not the streaming connection) -- kept only so fetchRecentCandles
  // below can make on-demand getHistoricalCandles REST calls after boot, same object
  // connect() already creates once for seedHistoricalCandles.
  account: MetatraderAccount | null;
}
const connectionStatesKey = Symbol.for("forex-ai.metaApiConnection.states");
type GlobalWithConnectionStates = typeof globalThis & { [connectionStatesKey]?: Map<AccountKey, ConnectionState> };
const connectionStatesGlobal = globalThis as GlobalWithConnectionStates;
const connectionStates: Map<AccountKey, ConnectionState> =
  connectionStatesGlobal[connectionStatesKey] ?? (connectionStatesGlobal[connectionStatesKey] = new Map());

// Never falls back to another account's state — a demo connection that was never
// started (not configured, or still starting up) must read as "no connection", not
// silently pick up live's connection. This is the mechanism that makes an unconfigured
// or not-yet-ready DEMO fail closed.
function stateFor(accountKey: AccountKey): ConnectionState {
  let state = connectionStates.get(accountKey);
  if (!state) {
    state = { connection: null, pendingConnection: null, lastUpdateAt: null, account: null };
    connectionStates.set(accountKey, state);
  }
  return state;
}

// Bumped at the start of every connect() attempt (including forceReconnect's) and
// checked between each staggered network call inside it -- an attempt that's been
// superseded by a newer one stops issuing further subscribe/unsubscribe calls instead
// of continuing to run in the background. Without this, a forceReconnect fired while the
// previous connect() was still stuck mid-loop left BOTH attempts making calls against
// the same account's 10-calls/60s MetaApi rate limit concurrently -- confirmed as a real
// production incident (2026-08-30): every watchdog escalation compounded the very
// rate-limit contention it was trying to recover from instead of clearing it, so the
// connection never actually came back until a code fix, not just a redeploy.
const connectGenerationKey = Symbol.for("forex-ai.metaApiConnection.connectGeneration");
type GlobalWithConnectGeneration = typeof globalThis & { [connectGenerationKey]?: Map<AccountKey, number> };
const connectGenerationGlobal = globalThis as GlobalWithConnectGeneration;
const connectGeneration: Map<AccountKey, number> =
  connectGenerationGlobal[connectGenerationKey] ?? (connectGenerationGlobal[connectGenerationKey] = new Map());

/** See predictionPrimer.ts -- display-only, so the dashboard's per-engine read is back
 * seconds after a (re)connect instead of at the next candle close. */
function primeAfterSeed(): void {
  const primed = primePredictionsFromHistory(PAIRS, SIGNAL_TIMEFRAMES);
  console.log(`[market] primed ${primed} engine reading(s) from seeded history (display only)`);
}

/** REST candle source for whichever backend is active -- null when this account has none yet. */
function candleSourceFor(accountKey: AccountKey): HistoricalCandleSource | null {
  if (usesMt5Bridge(accountKey)) return isBridgeConfigured(accountKey) ? bridgeCandleSource(accountKey) : null;
  return stateFor(accountKey).account;
}

/** The same data-account-only REST refreshers connect() starts for MetaApi, for the bridge. */
function startCandleRefreshers(source: HistoricalCandleSource): void {
  downgradedPairs.clear();
  void seedHistoricalCandles(source)
    .then(primeAfterSeed)
    .catch((error: unknown) => {
      console.error("[market] historical candle seeding failed entirely (live polling unaffected):", error);
    });
  startHigherTimeframeRefresh(source);
  startDowngradedCandleRefresh(source);
  startStaleLiveCandleRefresh(source);
}

function connectBridge(accountKey: AccountKey): Promise<void> {
  return startBridge(accountKey, {
    ingestCandle,
    handleClosedDeal,
    startCandleRefreshers,
    isDataAccount: (key) => key === dataAccountKey(),
    signalTimeframes: SIGNAL_TIMEFRAMES,
  });
}

async function connect(accountKey: AccountKey): Promise<void> {
  if (usesMt5Bridge(accountKey)) return connectBridge(accountKey);
  const myGeneration = (connectGeneration.get(accountKey) ?? 0) + 1;
  connectGeneration.set(accountKey, myGeneration);
  const isSuperseded = () => connectGeneration.get(accountKey) !== myGeneration;

  const vars = ACCOUNT_ENV_VARS[accountKey];
  const token = requireEnv(vars.token);
  const accountId = requireEnv(vars.accountId);

  const api = new MetaApi(token);
  const account = await api.metatraderAccountApi.getAccount(accountId);

  // Only "live" needs candle history -- "demo" is purely an execution target (see
  // MarketSyncListener above), not a second signal engine. Fire-and-forget, not
  // awaited: this used to run BEFORE the streaming connect below, meaning the entire
  // live engine sat fully disconnected (status: "disconnected", no prices, no signals)
  // for as long as all 60 pair/timeframe REST calls took -- a real, measured startup
  // cost on every cold boot/redeploy. Seeding is backfill for the candle store, not a
  // prerequisite for being connected: API routes and the signal engine already tolerate
  // an empty store until live ticks or this seeding fills it in naturally (see
  // seedHistoricalCandles' own doc comment). Running it concurrently with connect()
  // instead means the two no longer add together -- total time is whichever is slower,
  // not both. Never allowed to abort the connection -- seedHistoricalCandles already
  // catches its own per-symbol failures, but this .catch() is defense in depth against
  // a more systemic seeding failure (e.g. MetaApi's market-data API itself unreachable
  // at boot) also taking down the streaming connection, which is the actually critical
  // piece (real-time prices, candles, and the ability to execute at all). A confirmed
  // real incident: one transient 504 here previously left the live engine fully
  // disconnected until the next redeploy, since ensureMetaApiConnection is only ever
  // attempted once at boot.
  if (accountKey === dataAccountKey()) {
    // A brand-new connection's own subscribe loop (below) hasn't had a chance to downgrade
    // anything yet -- whatever this set held is from the connection being replaced, and
    // would otherwise leave refreshDowngradedPairsOnce REST-polling pairs that may already
    // be fine again under the fresh connection.
    downgradedPairs.clear();
    void seedHistoricalCandles(account)
      .then(primeAfterSeed)
      .catch((error: unknown) => {
        console.error("[market] historical candle seeding failed entirely (live streaming unaffected):", error);
      });
    // Idempotent (state.started guard inside) -- safe to call on every connect(),
    // including a forced reconnect, without spawning a second interval.
    startHigherTimeframeRefresh(account);
    startDowngradedCandleRefresh(account);
    startStaleLiveCandleRefresh(account);
  }

  const connection = account.getStreamingConnection();
  connection.addSynchronizationListener(
    new MarketSyncListener(accountKey, accountKey === dataAccountKey() ? connection : undefined, myGeneration)
  );

  // Tracked here, before either of the two awaits below (connect()/waitSynchronized())
  // that can legitimately take a while -- see ConnectionState.pendingConnection's own
  // doc comment for the real incident this closes. If a NEWER attempt already superseded
  // this one in the moment between creating the connection object and reaching this
  // line, don't clobber its own (correct) pendingConnection with this stale one.
  if (!isSuperseded()) stateFor(accountKey).pendingConnection = connection;

  await connection.connect();
  await connection.waitSynchronized();

  // A terminal that once had more symbols subscribed -- e.g. the 2026-08-28 PAIRS
  // widen-then-revert (see types.ts's own doc comment on that incident) -- keeps
  // trying to maintain those stale subscriptions across every reconnect even after
  // this app stops requesting them, since MetaApi's terminal-side state persists
  // independently of what subscribeToMarketData asks for going forward. Confirmed as
  // a real, separate recurrence of the same downgrade storm hours after PAIRS was
  // already back to 9 -- no PAIRS change fired that time, and the symbols downgrading
  // (XAGUSDm, ETHUSDm) were exactly the ones the earlier widen had added and never
  // explicitly released. Explicitly unsubscribing anything the terminal reports beyond
  // today's PAIRS clears this permanently, instead of relying on a manual pause/
  // redeploy on app.metaapi.cloud every time this recurs. Same 6.5s stagger as the
  // subscribe loop below -- unsubscribeFromMarketData shares the same 10-calls/60s
  // account-level rate limit.
  //
  // Deliberately NOT limited to connection.subscribedSymbols -- confirmed by a real
  // production log that it doesn't cover this case: it's this SDK CLIENT's own local
  // subscription cache, so a brand-new connection instance (e.g. right after a
  // redeploy) starts with it empty and never sees a ghost symbol the client itself
  // never called subscribeToMarketData for this session, even though the ACCOUNT's own
  // server-side terminal state still has it and keeps emitting real downgrade events
  // for it. Unioned with every Pair the type union has ever named (ALL_PAIRS) minus
  // today's PAIRS instead, so a historically-widened-then-reverted symbol always gets a
  // real unsubscribe attempt regardless of what the client-side cache happens to know.
  const wantedSymbols = new Set(PAIRS.map(brokerSymbol));
  const historicallyStale = HISTORICALLY_SUBSCRIBED_PAIRS.filter((pair) => !PAIRS.includes(pair)).map(brokerSymbol);
  const staleSymbols = [...new Set([...connection.subscribedSymbols.filter((symbol) => !wantedSymbols.has(symbol)), ...historicallyStale])];
  for (const [index, symbol] of staleSymbols.entries()) {
    if (isSuperseded()) {
      console.log(`[market] ${accountKey} connect() attempt superseded by a newer one -- abandoning mid stale-unsubscribe`);
      // Fire-and-forget, deliberately not awaited -- this attempt is already being
      // abandoned specifically because it's been slow/stuck, so blocking its own return
      // on close() settling would defeat the point of superseding it in the first place.
      void connection.close().catch(() => {});
      return;
    }
    if (index > 0) await new Promise((resolve) => setTimeout(resolve, SUBSCRIBE_STAGGER_MS));
    try {
      await withTimeout(
        connection.unsubscribeFromMarketData(symbol, [{ type: "quotes" }, { type: "candles" }]),
        STALE_UNSUBSCRIBE_TIMEOUT_MS,
        `${accountKey} unsubscribe stale symbol ${symbol}`
      );
      console.log(`[market] ${accountKey} unsubscribed stale symbol ${symbol}`);
    } catch (error: unknown) {
      console.error(`[market] ${accountKey} failed to unsubscribe stale symbol ${symbol}:`, error);
    }
  }
  if (staleSymbols.length > 0) await new Promise((resolve) => setTimeout(resolve, SUBSCRIBE_STAGGER_MS));

  for (const [index, pair] of PAIRS.entries()) {
    if (isSuperseded()) {
      console.log(`[market] ${accountKey} connect() attempt superseded by a newer one -- abandoning mid pair-subscribe`);
      void connection.close().catch(() => {});
      return;
    }
    if (index > 0) await new Promise((resolve) => setTimeout(resolve, SUBSCRIBE_STAGGER_MS));
    try {
      await connection.subscribeToMarketData(
        brokerSymbol(pair),
        // "demo" only ever needs quotes -- enough for terminalState.accountInformation/
        // specification/positions, never candles (it's purely an execution target, no
        // second signal engine, see MarketSyncListener's own doc comment above).
        accountKey === dataAccountKey() ? liveSubscriptionsForPair(pair) : [{ type: "quotes" }]
      );
    } catch (error: unknown) {
      // A real, confirmed gap: this call threw uncaught (e.g. a rate-limit rejection on
      // an already-thrashing account) previously aborted this whole loop, silently
      // leaving every PAIR AFTER the failing one in this array -- USOIL and ETH/USD sit
      // last -- never subscribed for the entire lifetime of this connection, with no
      // error ever naming them. onSubscriptionDowngraded's own recovery machinery only
      // ever fires for a symbol that got subscribed at least once, so a pair stuck this
      // way never self-heals; only catching this and moving on (same posture as the
      // unsubscribe-stale-symbols loop just above) lets the rest of PAIRS still get a
      // real attempt.
      console.error(`[market] ${accountKey} failed to subscribe ${brokerSymbol(pair)} (${pair}) -- continuing with the rest of PAIRS:`, error);
    }
  }

  // Final guard, in case this attempt was superseded right after the last loop check
  // passed -- must never let a stale, abandoned connection clobber a fresher one that
  // already finished and is streaming real data.
  if (isSuperseded()) {
    console.log(`[market] ${accountKey} connect() attempt superseded by a newer one -- discarding the connection it just finished building`);
    void connection.close().catch(() => {});
    return;
  }

  const state = stateFor(accountKey);
  state.connection = connection;
  state.pendingConnection = null;
  state.account = account;

  // A real gap the try/catch above doesn't cover: subscribeToMarketData can return
  // successfully for a symbol the broker's OWN terminal never actually recognizes (wrong
  // name/suffix for this specific account), in which case no data ever arrives but no
  // error is ever thrown either -- total silence, indistinguishable in the logs from a
  // healthy-but-quiet symbol. Checking the terminal's own synced specification right
  // after connect (present only for a symbol the broker actually serves) surfaces that
  // case immediately instead of it only showing up as "Check a Pair" reporting stale
  // data hours later with no clue why.
  if (accountKey === dataAccountKey()) {
    for (const pair of PAIRS) {
      if (!getSymbolSpecification(pair, accountKey)) {
        console.error(`[market] live: broker terminal has no specification for ${brokerSymbol(pair)} (${pair}) -- this symbol name may not exist on this account, so it can never receive real data`);
      }
    }
  }

  console.log(`[market] ${accountKey} account connected and streaming ${PAIRS.join(", ")}`);
}

// --- Broker accessors (execution engine + API routes read through these, never the SDK directly) ---

export type ConnectionStatus = "live" | "reconnecting" | "disconnected";

/**
 * "live" requires the full chain to be healthy: MetaApi's own sync finished, MetaApi is
 * connected to the MT5 terminal, and that terminal is itself connected to the broker.
 * Any one of those being false means data could be stale even though the process is
 * technically still running -- "reconnecting" covers all of those cases without trying
 * to distinguish which specific link dropped.
 */
export function getConnectionStatus(accountKey: AccountKey = "live"): { status: ConnectionStatus; lastUpdateAt: number | null } {
  if (usesMt5Bridge(accountKey)) return bridgeConnectionStatus(accountKey);
  const state = stateFor(accountKey);
  const connection = state.connection;
  if (!connection) return { status: "disconnected", lastUpdateAt: state.lastUpdateAt };

  const healthy = connection.synchronized && connection.terminalState.connected && connection.terminalState.connectedToBroker;
  return { status: healthy ? "live" : "reconnecting", lastUpdateAt: state.lastUpdateAt };
}

/**
 * On-demand REST fetch, not a live subscription -- used by the M5 entry-confirmation
 * gate (see onCandlesUpdated below and m5Confirmation.ts). Deliberately NOT a live
 * candle stream: M5 was dropped from the permanent subscriptions earlier for exactly
 * this reason (see connect()'s own comment above) after it caused MetaApi to rate-limit
 * other pairs' candle subscriptions. Calling this only at the rare moment a candidate
 * signal is about to fire, never on every tick, avoids that entirely. Reuses the same
 * getHistoricalCandles REST call and candle-mapping shape seedHistory.ts already uses
 * for the initial history seed, just a small bar count instead of a full backfill.
 * Never throws -- returns [] on any failure so a fetch hiccup just reads as "not
 * confirmed" (see confirmsDirection's own fail-closed doc comment), not a crash.
 */
export async function fetchRecentCandles(pair: Pair, timeframe: Timeframe, barCount: number, accountKey: AccountKey = dataAccountKey()): Promise<Candle[]> {
  const account = candleSourceFor(accountKey);
  if (!account) return [];
  try {
    const raw = await limitedGetHistoricalCandles(account, brokerSymbol(pair), timeframe, new Date(), barCount, "high");
    return raw.map((c) => ({ time: c.time.getTime(), open: c.open, high: c.high, low: c.low, close: c.close, tickVolume: c.tickVolume }));
  } catch (error) {
    console.error(`[market] on-demand ${timeframe} candle fetch failed for ${pair}:`, error);
    return [];
  }
}

export function getAccountInformation(accountKey: AccountKey = "live"): AccountInfo | undefined {
  if (usesMt5Bridge(accountKey)) return bridgeAccountInformation(accountKey);
  const info = stateFor(accountKey).connection?.terminalState.accountInformation;
  if (!info) return undefined;
  return { balance: info.balance, equity: info.equity, freeMargin: info.freeMargin, margin: info.margin, tradeAllowed: info.tradeAllowed };
}

/** Per-symbol trading permission/constraint, separate from getSymbolSpecification
 * (which feeds computeLotSize's sizing-critical math) so the System Health panel's own
 * needs never touch that sizing-relevant type. Same cached terminalState.specification()
 * read -- no new network call. */
export function getSymbolTradingInfo(pair: Pair, accountKey: AccountKey = "live"): { tradeMode: string | undefined; stopsLevel: number } | undefined {
  if (usesMt5Bridge(accountKey)) return bridgeSymbolTradingInfo(pair, accountKey);
  const spec = stateFor(accountKey).connection?.terminalState.specification(brokerSymbol(pair));
  if (!spec) return undefined;
  return { tradeMode: spec.tradeMode, stopsLevel: spec.stopsLevel };
}

/** Total open positions on the account, including any not opened by this app — used for
 * risk limits. Excludes a position mid-close from a fresh invalidation exit (see
 * pendingInvalidationClose.ts) — this is MetaApi's own live broker state, which won't
 * reflect that close until the broker actually processes it, and this is the only
 * caller of this function (executionEngine.ts's maxConcurrentPositions check), so the
 * exclusion can't mislead any other reader of "how many positions are open right now"
 * (getOpenPositions below is unaffected, deliberately). */
export function getOpenPositionCount(accountKey: AccountKey = "live"): number {
  return getOpenPositionIds(accountKey).length;
}

/** The broker ids behind getOpenPositionCount, so a caller can tell whose positions they are. */
export function getOpenPositionIds(accountKey: AccountKey = "live"): string[] {
  if (usesMt5Bridge(accountKey)) return bridgeRawPositionIds(accountKey).filter((id) => !isPending(id));
  const positions = stateFor(accountKey).connection?.terminalState.positions ?? [];
  return positions.map((p) => String(p.id)).filter((id) => !isPending(id));
}

/** Open positions mapped to our tracked pairs only (skips symbols outside PAIRS, e.g. opened manually). */
export function getOpenPositions(accountKey: AccountKey = "live"): OpenPosition[] {
  if (usesMt5Bridge(accountKey)) return bridgeOpenPositions(accountKey);
  const positions = stateFor(accountKey).connection?.terminalState.positions ?? [];
  const result: OpenPosition[] = [];
  for (const raw of positions) {
    const pair = pairForBrokerSymbol(raw.symbol);
    if (!pair) continue;
    result.push({
      id: String(raw.id),
      pair,
      direction: raw.type === "POSITION_TYPE_BUY" ? "long" : "short",
      lots: raw.volume,
      openPrice: raw.openPrice,
      currentPrice: raw.currentPrice,
      stopLoss: raw.stopLoss,
      takeProfit: raw.takeProfit,
      profit: raw.profit,
      clientId: raw.clientId,
    });
  }
  return result;
}

export function getSymbolSpecification(pair: Pair, accountKey: AccountKey = "live"): SymbolSpec | undefined {
  if (usesMt5Bridge(accountKey)) return bridgeSymbolSpecification(pair, accountKey);
  const spec = stateFor(accountKey).connection?.terminalState.specification(brokerSymbol(pair));
  if (!spec) return undefined;
  return { contractSize: spec.contractSize, volumeStep: spec.volumeStep, volumeMin: spec.minVolume, volumeMax: spec.maxVolume, point: spec.point };
}

export type PlaceOrderResult =
  | { success: true; filledEntry: number; brokerPositionId?: string; brokerOrderId?: string }
  | { success: false; numericCode?: number; stringCode?: string; message: string };

// Response codes that indicate success, per MetatraderTradeResponse.numericCode's docs.
const TRADE_SUCCESS_CODES = new Set([0, 10008, 10009, 10010, 10025]);

export async function placeMarketOrder(
  pair: Pair,
  direction: "long" | "short",
  lots: number,
  stopLoss: number,
  takeProfit: number,
  requestedEntry: number,
  accountKey: AccountKey = "live"
): Promise<PlaceOrderResult> {
  if (usesMt5Bridge(accountKey)) return placeMarketOrderViaBridge(pair, direction, lots, stopLoss, takeProfit, requestedEntry, accountKey);
  const connection = stateFor(accountKey).connection;
  if (!connection) return { success: false, message: `no active MetaApi connection (${accountKey})` };
  const symbol = brokerSymbol(pair);
  // Shows up as the position's comment in MT5 itself, so a trade is identifiable
  // in the broker terminal, not just on the dashboard.
  const comment = direction === "long" ? "JUDE" : "OMINI";

  // No clientId -- confirmed in production (a real, repeated "Validation failed...
  // clientId... must match required pattern" rejection from MetaApi) that it validates
  // clientId against an undocumented pattern neither a flat hex string nor an
  // underscore-prefixed one satisfied. It's optional (this app's own idempotency guard,
  // positionStore.hasExecuted() checked synchronously before this call ever runs, is the
  // real, primary protection against a duplicate order -- clientId was only ever
  // defense-in-depth on top of that), so rather than keep guessing at an unpublished
  // regex, this simply stops sending the one field that kept getting every order
  // rejected outright.
  let response: MetatraderTradeResponse;
  try {
    response =
      direction === "long"
        ? await connection.createMarketBuyOrder(symbol, lots, stopLoss, takeProfit, { comment })
        : await connection.createMarketSellOrder(symbol, lots, stopLoss, takeProfit, { comment });
  } catch (error) {
    // MetaApi's SDK throws (rather than returning a normal response) for a validation-
    // level rejection, and its own Error.message alone is often just "Validation failed
    // (<trace id>)" with no real detail -- but the thrown object frequently carries
    // additional properties (details/numericCode/stringCode/trace id) the SDK attaches
    // beyond the base Error shape. Logged in full here (server-side only, never returned
    // to the client) so a genuinely opaque rejection like that has an actual diagnosable
    // reason in the logs next time, instead of only the same bare trace id every time.
    console.error(`[metaapi] createMarket${direction === "long" ? "Buy" : "Sell"}Order threw for ${symbol} (${accountKey}):`, {
      error,
      errorKeys: error && typeof error === "object" ? Object.keys(error) : undefined,
      errorJson: (() => {
        try {
          return JSON.stringify(error);
        } catch {
          return undefined;
        }
      })(),
      lots,
      stopLoss,
      takeProfit,
      requestedEntry,
    });
    return { success: false, message: error instanceof Error ? error.message : String(error) };
  }

  if (!TRADE_SUCCESS_CODES.has(response.numericCode)) {
    return { success: false, numericCode: response.numericCode, stringCode: response.stringCode, message: response.message };
  }

  // The trade response doesn't carry the actual fill price — read it back from the
  // now-open position once the local terminal state has synced it. A real, confirmed
  // gap (2026-09-11): checking immediately, only once, missed the real fill on 18 of 21
  // real signal-sourced trades on record (silently falling back to requestedEntry
  // instead, making every one of them LOOK like exactly zero slippage happened -- not
  // because it didn't, but because the position sync genuinely hadn't caught up yet at
  // that exact synchronous instant). Short, bounded retry here closes that gap: the
  // order has already been placed by this point regardless, so this wait only affects
  // how accurate the RECORDED fill price is, never whether/when the trade itself
  // executes. Falls back to requestedEntry only if the position still hasn't appeared
  // after the full window -- an honest "couldn't confirm the real price" case, not
  // expected to be common.
  // 2026-12-10: ten demo fills came back with an orderId but no positionId, so they were saved with no id: never
  // journaled when they closed, never managed, and not counted by the open-trade cap. MetaTrader gives the position
  // a market order opens the order's own ticket (placeLimitOrder below relies on the same rule), so use that.
  const positionId = response.positionId || response.orderId;
  const lookup = await waitForOpenedPosition(connection, positionId);
  // Real, confirmed gap (2026-09-12/13): a console-log-only version of this diagnostic
  // already caught one real fill, but the evidence was gone before anyone could read it
  // -- a deploy in between tore down the old container, and Railway only ever keeps the
  // CURRENT container's logs. Persisted here instead so the next one survives regardless
  // of what gets deployed in between -- see fillPriceCheckLog's own doc comment.
  recordFillPriceCheck({
    account: accountKey,
    pair,
    direction,
    requestedEntry,
    brokerPositionId: positionId,
    found: lookup.position !== undefined,
    attempts: lookup.attempts,
    openPrice: lookup.position?.openPrice ?? null,
    presentPositionIds: lookup.presentIds ?? null,
  });
  return {
    success: true,
    filledEntry: lookup.position?.openPrice ?? requestedEntry,
    brokerPositionId: positionId,
    brokerOrderId: response.orderId,
  };
}

/**
 * A pending limit order at the signal's own entry, expiring at `expiresAt` (operator request
 * 2026-11-03 -- see executionEngine.ts's limit-entry branch). MetaTrader gives the position
 * that a filled order opens the order's own ticket, so the order id doubles as the
 * brokerPositionId every later lookup (autopilot slots, the journal) matches on. MetaApi
 * only; the MT5 bridge has no pending-order call, so it refuses rather than market-fills.
 */
export async function placeLimitOrder(
  pair: Pair,
  direction: "long" | "short",
  lots: number,
  entry: number,
  stopLoss: number,
  takeProfit: number,
  expiresAt: Date,
  accountKey: AccountKey = "live"
): Promise<PlaceOrderResult> {
  if (usesMt5Bridge(accountKey)) return { success: false, message: "limit orders aren't supported over the MT5 bridge" };
  const connection = stateFor(accountKey).connection;
  if (!connection) return { success: false, message: `no active MetaApi connection (${accountKey})` };
  const symbol = brokerSymbol(pair);
  const options = { comment: direction === "long" ? "JUDE" : "OMINI", expiration: { type: "ORDER_TIME_SPECIFIED", time: expiresAt } };
  let response: MetatraderTradeResponse;
  try {
    response =
      direction === "long"
        ? await connection.createLimitBuyOrder(symbol, lots, entry, stopLoss, takeProfit, options)
        : await connection.createLimitSellOrder(symbol, lots, entry, stopLoss, takeProfit, options);
  } catch (error) {
    console.error(`[metaapi] createLimit${direction === "long" ? "Buy" : "Sell"}Order threw for ${symbol} (${accountKey}):`, error);
    return { success: false, message: error instanceof Error ? error.message : String(error) };
  }
  if (!TRADE_SUCCESS_CODES.has(response.numericCode)) {
    return { success: false, numericCode: response.numericCode, stringCode: response.stringCode, message: response.message };
  }
  return { success: true, filledEntry: entry, brokerPositionId: response.orderId, brokerOrderId: response.orderId };
}

/** Whether a limit order already waits on this pair and side, so a repeat signal from the
 * same zone can't stack a second one. */
export function hasPendingLimitOrder(pair: Pair, direction: "long" | "short", accountKey: AccountKey = "live"): boolean {
  if (usesMt5Bridge(accountKey)) return false;
  const orders = stateFor(accountKey).connection?.terminalState.orders ?? [];
  const type = direction === "long" ? "ORDER_TYPE_BUY_LIMIT" : "ORDER_TYPE_SELL_LIMIT";
  return orders.some((order) => order.symbol === brokerSymbol(pair) && order.type === type);
}

/** placeMarketOrder's bridge path. MT5's order_send reports the real fill price directly
 * (result.price), so there's no terminal-sync wait like MetaApi's waitForOpenedPosition. */
async function placeMarketOrderViaBridge(
  pair: Pair,
  direction: "long" | "short",
  lots: number,
  stopLoss: number,
  takeProfit: number,
  requestedEntry: number,
  accountKey: AccountKey
): Promise<PlaceOrderResult> {
  const symbol = brokerSymbol(pair);
  const comment = direction === "long" ? "JUDE" : "OMINI";
  let result;
  try {
    result = await bridgeClient.placeMarketOrder(accountKey, { symbol, direction, lots, stopLoss, takeProfit, comment });
  } catch (error) {
    console.error(`[mt5-bridge] market ${direction} order failed for ${symbol} (${accountKey}):`, { error, lots, stopLoss, takeProfit, requestedEntry });
    return { success: false, message: error instanceof Error ? error.message : String(error) };
  }
  if (!result.success) {
    return { success: false, numericCode: result.numericCode ?? undefined, message: result.message ?? "order not filled" };
  }
  await refreshBridgeStateNow(accountKey);
  return {
    success: true,
    filledEntry: result.filledEntry ?? requestedEntry,
    brokerPositionId: result.brokerPositionId ?? undefined,
    brokerOrderId: result.brokerOrderId ?? undefined,
  };
}

/** Shared shape for the bridge's modify/close calls -- same never-throw-on-rejection
 * contract as their MetaApi counterparts. */
async function bridgeTradeCall(
  accountKey: AccountKey,
  call: () => Promise<{ success: boolean; numericCode?: number | null; message?: string | null }>
): Promise<ModifyPositionResult> {
  try {
    const result = await call();
    if (!result.success) return { success: false, numericCode: result.numericCode ?? undefined, message: result.message ?? "rejected by broker" };
  } catch (error) {
    return { success: false, message: error instanceof Error ? error.message : String(error) };
  }
  await refreshBridgeStateNow(accountKey);
  return { success: true };
}

const FILL_PRICE_POLL_TIMEOUT_MS = 2_000;
const FILL_PRICE_POLL_INTERVAL_MS = 150;

interface FillPriceLookup {
  position: { openPrice: number } | undefined;
  attempts: number;
  /** Only populated on timeout -- the real position ids present at that moment, so a
   * genuine id-matching bug can be told apart from the sync just not catching up yet. */
  presentIds?: (string | number)[];
}

// Real, confirmed root cause (2026-09-18): this compared p.id (declared `number` in the
// SDK's own .d.ts) against Number(positionId) -- but fillPriceCheckLog's persisted
// evidence showed EVERY SINGLE recorded check (33 of 33 since the retry/logging went in
// on 2026-09-12) timed out as "not found", even though the exact broker position id it
// was looking for was present in presentIds every single time -- e.g. brokerPositionId
// "5779095613" alongside presentIds ["5779095613"]. That is not the sync failing to
// catch up (which would show the id genuinely absent); it's a strict-equality type
// mismatch: this account's real terminalState.positions carry `.id` as a STRING at
// runtime despite the SDK's own type declaration, so `p.id === Number(positionId)`
// (string === number) can never be true regardless of whether the value matches.
// filledEntry has silently fallen back to requestedEntry on 100% of trades since this
// diagnostic existed -- real entry slippage has never actually been measured. Comparing
// both sides as strings fixes it regardless of which runtime type either side turns out
// to be, without needing to trust either declared type.
/** Polls the connection's own terminal state for the newly-opened position (real
 * fill price included) for up to FILL_PRICE_POLL_TIMEOUT_MS -- see placeMarketOrder's
 * own doc comment for why a single immediate check missed it most of the time. Never
 * throws; `position` is undefined on timeout, letting the caller fall back honestly. */
async function waitForOpenedPosition(connection: StreamingMetaApiConnectionInstance, positionId: string | undefined): Promise<FillPriceLookup> {
  if (positionId === undefined) return { position: undefined, attempts: 0 };
  const deadline = Date.now() + FILL_PRICE_POLL_TIMEOUT_MS;
  let attempts = 0;
  for (;;) {
    attempts++;
    const position = connection.terminalState.positions.find((p) => String(p.id) === positionId);
    if (position) {
      console.log(`[metaapi] waitForOpenedPosition found id=${positionId} after ${attempts} attempt(s), openPrice=${position.openPrice}`);
      return { position, attempts };
    }
    if (Date.now() >= deadline) {
      const presentIds = connection.terminalState.positions.map((p) => p.id);
      console.log(`[metaapi] waitForOpenedPosition TIMED OUT for id=${positionId} after ${attempts} attempt(s); terminalState.positions ids=[${presentIds.join(", ")}]`);
      return { position: undefined, attempts, presentIds };
    }
    await new Promise((resolve) => setTimeout(resolve, FILL_PRICE_POLL_INTERVAL_MS));
  }
}

export type MarginCheckResult = { success: true; marginRequired: number | null } | { success: false; message: string };

/**
 * A real, genuinely safe broker-side dry run -- calculates the margin a market order
 * would require WITHOUT ever placing one (calculateMargin is a pure calculation RPC on
 * MetaApi's own server; it never touches the account's open positions or balance). Built
 * for the "does execution/broker connectivity actually work, independent of whether
 * there's enough free margin to place a real trade" diagnostic (operator request,
 * 2026-09-09) -- proves the full real round trip (connection alive, symbol resolves,
 * broker accepts the request shape) without ever risking a real position, on LIVE or
 * demo alike. `marginRequired: null` only when the broker genuinely can't calculate it
 * (e.g. an unrecognized symbol) -- see Margin's own "if margin can not be calculated,
 * then this field is not defined" doc comment; that's still a successful round trip, just
 * an honest "couldn't price it" answer, not a failure of this check itself.
 */
export async function calculateOrderMargin(
  pair: Pair,
  direction: "long" | "short",
  lots: number,
  openPrice: number,
  accountKey: AccountKey = "live"
): Promise<MarginCheckResult> {
  if (usesMt5Bridge(accountKey)) {
    try {
      const result = await bridgeClient.calculateMargin(accountKey, { symbol: brokerSymbol(pair), direction, lots, openPrice });
      return result.success ? { success: true, marginRequired: result.requiredMargin ?? null } : { success: false, message: result.message ?? "margin check failed" };
    } catch (error) {
      return { success: false, message: error instanceof Error ? error.message : String(error) };
    }
  }
  const connection = stateFor(accountKey).connection;
  if (!connection) return { success: false, message: `no active MetaApi connection (${accountKey})` };
  const symbol = brokerSymbol(pair);
  try {
    const result = await connection.calculateMargin({
      symbol,
      type: direction === "long" ? "ORDER_TYPE_BUY" : "ORDER_TYPE_SELL",
      volume: lots,
      openPrice,
    });
    return { success: true, marginRequired: result.margin ?? null };
  } catch (error) {
    return { success: false, message: error instanceof Error ? error.message : String(error) };
  }
}

export type ModifyPositionResult = { success: true } | { success: false; numericCode?: number; stringCode?: string; message: string };

export interface ModifyPositionInput {
  stopLoss?: number;
  takeProfit?: number;
  trailingStopLoss?: TrailingStopLoss;
}

/**
 * Used by positionManager.ts for break-even moves and arming a trailing stop, and by
 * app/api/positions/[id]/modify for an operator's own manual stop-loss/take-profit edit
 * on an open position. Mirrors placeMarketOrder's own shape: never throws on a
 * broker-level rejection (e.g. a position that already closed a moment earlier), only on
 * a genuine transport-level exception, so a poller iterating many positions can log one
 * failure and keep going rather than crash the whole cycle.
 */
export async function modifyPosition(positionId: string, input: ModifyPositionInput, accountKey: AccountKey = "live"): Promise<ModifyPositionResult> {
  if (usesMt5Bridge(accountKey)) {
    const result = await bridgeTradeCall(accountKey, () => bridgeClient.modifyPosition(accountKey, positionId, { stopLoss: input.stopLoss, takeProfit: input.takeProfit }));
    // MT5 has no API-reachable trailing stop -- bridgeConnection.ts ratchets it instead
    // (see applyTrailingStops). Only armed once the initial modify actually succeeded.
    if (result.success && input.trailingStopLoss?.distance) {
      setBridgeTrailingStop(accountKey, positionId, input.trailingStopLoss.distance.distance);
    }
    return result;
  }
  const connection = stateFor(accountKey).connection;
  if (!connection) return { success: false, message: `no active MetaApi connection (${accountKey})` };

  let response: MetatraderTradeResponse;
  try {
    response = await connection.modifyPosition(positionId, input.stopLoss, input.takeProfit, input.trailingStopLoss);
  } catch (error) {
    return { success: false, message: error instanceof Error ? error.message : String(error) };
  }

  if (!TRADE_SUCCESS_CODES.has(response.numericCode)) {
    return { success: false, numericCode: response.numericCode, stringCode: response.stringCode, message: response.message };
  }
  return { success: true };
}

/**
 * Used by positionInvalidation.ts's early-exit path, and by app/api/positions/[id]/close
 * for an operator's own manual "close this one now" click. Same non-throwing-on-broker-
 * rejection posture as modifyPosition/placeMarketOrder above.
 */
export async function closePosition(positionId: string, accountKey: AccountKey = "live"): Promise<ModifyPositionResult> {
  if (usesMt5Bridge(accountKey)) return bridgeTradeCall(accountKey, () => bridgeClient.closePosition(accountKey, positionId));
  const connection = stateFor(accountKey).connection;
  if (!connection) return { success: false, message: `no active MetaApi connection (${accountKey})` };

  let response: MetatraderTradeResponse;
  try {
    response = await connection.closePosition(positionId, {});
  } catch (error) {
    return { success: false, message: error instanceof Error ? error.message : String(error) };
  }

  if (!TRADE_SUCCESS_CODES.has(response.numericCode)) {
    return { success: false, numericCode: response.numericCode, stringCode: response.stringCode, message: response.message };
  }
  return { success: true };
}

/**
 * Used by positionManager.ts's partial take-profit action (see evaluatePositionForManagement)
 * -- never called anywhere else. Same non-throwing-on-broker-rejection posture as
 * closePosition/modifyPosition above; the position itself stays open at the reduced
 * volume afterward (this is not a full close), which is exactly why partial closes are
 * deliberately kept out of the trade journal entirely -- see positionManager.ts's own
 * doc comment on that decision.
 */
export async function closePositionPartially(positionId: string, volume: number, accountKey: AccountKey = "live"): Promise<ModifyPositionResult> {
  if (usesMt5Bridge(accountKey)) return bridgeTradeCall(accountKey, () => bridgeClient.closePositionPartially(accountKey, positionId, volume));
  const connection = stateFor(accountKey).connection;
  if (!connection) return { success: false, message: `no active MetaApi connection (${accountKey})` };

  let response: MetatraderTradeResponse;
  try {
    response = await connection.closePositionPartially(positionId, volume, {});
  } catch (error) {
    return { success: false, message: error instanceof Error ? error.message : String(error) };
  }

  if (!TRADE_SUCCESS_CODES.has(response.numericCode)) {
    return { success: false, numericCode: response.numericCode, stringCode: response.stringCode, message: response.message };
  }
  return { success: true };
}

/**
 * The "Close All Positions" emergency action -- loops the existing single-position
 * closePosition wrapper above, no new broker logic. Closes are attempted serially (not
 * Promise.all), matching this file's existing single-account/serial-call posture
 * elsewhere (seedHistory.ts, historyLoader.ts) -- a broker rejecting one close due to a
 * transient error shouldn't race against others closing concurrently. A failure on one
 * position never stops the rest from being attempted.
 */
export async function closeAllPositions(accountKey: AccountKey = "live"): Promise<{ closed: string[]; failed: { id: string; reason: string }[] }> {
  const closed: string[] = [];
  const failed: { id: string; reason: string }[] = [];

  for (const position of getOpenPositions(accountKey)) {
    const result = await closePosition(position.id, accountKey);
    if (result.success) closed.push(position.id);
    else failed.push({ id: position.id, reason: result.message });
  }

  return { closed, failed };
}

const connectPromisesKey = Symbol.for("forex-ai.metaApiConnection.connectPromises");
type GlobalWithConnectPromises = typeof globalThis & { [connectPromisesKey]?: Map<AccountKey, Promise<void>> };
const g = globalThis as GlobalWithConnectPromises;
const connectPromises: Map<AccountKey, Promise<void>> = g[connectPromisesKey] ?? (g[connectPromisesKey] = new Map());

/** Idempotent per account: the first caller for a given account starts that account's
 * connection, later callers (for the same account) get the same promise. */
export function ensureMetaApiConnection(accountKey: AccountKey = "live"): Promise<void> {
  let promise = connectPromises.get(accountKey);
  if (!promise) {
    promise = connect(accountKey);
    connectPromises.set(accountKey, promise);
  }
  return promise;
}

const FORCE_RECONNECT_TIMEOUT_MS = 15_000;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([promise, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms))]);
}

/**
 * Recovery path for the resync-loop failure mode seen repeatedly in production: the SDK
 * gets stuck endlessly resynchronizing without ever completing, and nothing in this app
 * previously re-attempted a connection after boot -- ensureMetaApiConnection's cached
 * promise means a plain retry there is a no-op, and StreamingMetaApiConnectionInstance's
 * own connect() is documented as one-shot ("next calls will be ignored"). The only fix
 * that has ever actually cleared this tonight was a full process redeploy (a fresh
 * globalThis heap forcing connect() to genuinely rerun). This reproduces that same
 * "genuinely fresh connection" outcome without a real process restart: close() the
 * stuck instance (best-effort, time-boxed -- a truly wedged connection might not even
 * respond to close()) and rebuild via connect() below, which constructs an entirely new
 * MetaApi/account/connection object graph. Called by connectionWatchdog.ts once a
 * connection has been unhealthy long enough that it's very unlikely to self-recover.
 */
export async function forceReconnect(accountKey: AccountKey): Promise<void> {
  if (usesMt5Bridge(accountKey)) {
    // Make sure the poll loops exist (a no-op if they already do), then have the bridge
    // re-run its own terminal login -- the HTTP side has no connection object to rebuild.
    await ensureMetaApiConnection(accountKey);
    return reconnectBridge(accountKey);
  }
  // Invalidate callbacks from the old SDK listener before waiting for close() to settle.
  connectGeneration.set(accountKey, (connectGeneration.get(accountKey) ?? 0) + 1);
  const state = stateFor(accountKey);
  const stale = state.connection;
  // Real, confirmed gap (2026-09-16): an attempt still stuck awaiting its own
  // connection.waitSynchronized() (before connect() ever promotes it to state.connection)
  // was completely invisible here -- `stale` above read null, so it was never close()'d,
  // leaking a concurrent streaming connection to the same account on every single
  // escalation instead of replacing it. See ConnectionState.pendingConnection's own doc
  // comment for the full incident. Distinct object check -- once connect() succeeds,
  // pendingConnection and connection point at the exact same instance, and close()'ing
  // it twice is pointless (harmless, but pointless).
  const stalePending = state.pendingConnection !== stale ? state.pendingConnection : null;
  // Fail closed immediately, before the rebuild even starts -- getConnectionStatus must
  // read "disconnected" while this is in flight, never a falsely-healthy stale read off
  // the connection object we're about to discard.
  state.connection = null;
  state.pendingConnection = null;

  if (stale) {
    try {
      await withTimeout(stale.close(), FORCE_RECONNECT_TIMEOUT_MS, `${accountKey} stale connection close()`);
    } catch (error) {
      console.error(`[market] error closing stale ${accountKey} connection during forced reconnect (continuing anyway):`, error);
    }
  }
  if (stalePending) {
    try {
      await withTimeout(stalePending.close(), FORCE_RECONNECT_TIMEOUT_MS, `${accountKey} stale pending connection close()`);
    } catch (error) {
      console.error(`[market] error closing stale pending ${accountKey} connection during forced reconnect (continuing anyway):`, error);
    }
  }

  const fresh = connect(accountKey);
  connectPromises.set(accountKey, fresh);
  await fresh;
}
