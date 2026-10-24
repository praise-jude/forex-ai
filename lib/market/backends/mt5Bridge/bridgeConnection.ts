import type { AccountInfo, AccountKey, Candle, OpenPosition, Pair, SymbolSpec, Timeframe } from "../../types";
import { PAIRS } from "../../types";
import { priceStore } from "../../priceStore";
import { eventBus } from "../../eventBus";
import { brokerSymbol, pairForBrokerSymbol } from "../../symbols";
import { dealDedup } from "../../dealDedup";
import type { HistoricalCandle, HistoricalCandleSource } from "../../candleSource";
import { bridgeClient, type BridgeDeal, type BridgePosition } from "./bridgeClient";

/**
 * The MT5-bridge counterpart of metaApiConnection.ts's streaming connection. MetaApi PUSHES
 * prices, candles, positions and deals into a locally-synced terminalState; the
 * MetaTrader5 Python package behind the bridge has no push API at all, so this module
 * POLLS the bridge on short fixed intervals and keeps the same shape of in-memory state,
 * which is what lets every synchronous accessor in metaApiConnection.ts (getOpenPositions,
 * getAccountInformation, getSymbolSpecification...) keep its exact signature on either
 * backend. Never imported directly by anything except metaApiConnection.ts -- that file
 * stays the single broker boundary the rest of the app goes through.
 *
 * Everything that interprets market data (the signal engines, the deal-close risk/journal
 * path) is NOT reimplemented here: the hooks passed to startBridge() are
 * metaApiConnection.ts's own ingestCandle/handleClosedDeal, so a candle or deal that
 * arrives via the bridge goes through the identical pipeline a MetaApi one does.
 */

export interface BridgeHooks {
  /** metaApiConnection.ts's ingestCandle -- only called for the data account. */
  ingestCandle(pair: Pair, timeframe: Timeframe, candle: Candle): Promise<void>;
  /** metaApiConnection.ts's handleClosedDeal -- called once per genuinely new closing deal. */
  handleClosedDeal(accountKey: AccountKey, deal: ClosedDealEvent, equity: number): void;
  /** Starts the REST candle refreshers (seed, higher-timeframe, stale safety net) against this source. */
  startCandleRefreshers(source: HistoricalCandleSource): void;
  isDataAccount(accountKey: AccountKey): boolean;
  signalTimeframes: Timeframe[];
}

/** Structurally compatible with MetaApi's MetatraderDeal for every field handleClosedDeal reads. */
export interface ClosedDealEvent {
  id: string;
  positionId?: string;
  symbol?: string;
  profit: number;
  price?: number;
  reason?: string;
  time: Date;
}

// Poll cadences. All requests go to a process on this same machine (or LAN), and the
// bridge serializes every MT5 call onto one worker thread, so these are sized to keep the
// worker comfortably idle most of the time, not to squeeze out latency:
// - prices drive the dashboard ticker and executionEngine's price-drift/spread checks;
// - account/positions drive risk limits and positionManager (which itself polls on a
//   multi-second cycle, so 2s here is never the bottleneck);
// - candles: a signal can only fire once a bar CLOSES, detected when the next bar appears,
//   so a 5s poll adds at most 5s to a 15m signal's latency.
const PRICE_POLL_MS = 1_000;
const STATE_POLL_MS = 2_000;
const CANDLE_POLL_MS = 5_000;
const DEAL_POLL_MS = 10_000;
const HEALTH_POLL_MS = 5_000;
const SPEC_REFRESH_MS = 10 * 60_000;
// Status reads "live" only while state polls are actually succeeding -- a bridge that
// says connected but has stopped answering /account must not look healthy.
const STALE_STATE_MS = 15_000;
// Two bars: the one that may have just closed (so its final OHLC replaces whatever
// partial value the store holds) plus the forming one (whose appearance is what tells
// ingestCandle the previous bar closed).
const LIVE_CANDLE_BARS = 2;
// Generous on purpose -- deals are deduped by id, so a long window costs nothing but
// guarantees a close is still seen after a slow poll, a brief bridge outage, or a restart.
const DEAL_LOOKBACK_MINUTES = 120;

interface BridgeState {
  started: boolean;
  bridgeConnected: boolean;
  lastError: string | null;
  lastStateOkAt: number | null;
  lastUpdateAt: number | null;
  account: AccountInfo | undefined;
  positions: BridgePosition[];
  specs: Map<string, SymbolSpec>;
  tradingInfo: Map<string, { tradeMode: string; stopsLevel: number }>;
  /** Deal ids seen on the very first deal poll -- history that predates this process, never "just happened". */
  dealBaselineTaken: boolean;
  seenDeals: Set<string>;
  /** Emulated trailing stops: brokerPositionId -> trailing distance in price units. */
  trailing: Map<string, number>;
  timers: ReturnType<typeof setInterval>[];
  inFlight: Set<string>;
}

const statesKey = Symbol.for("forex-ai.mt5Bridge.states");
type GlobalWithBridgeStates = typeof globalThis & { [statesKey]?: Map<AccountKey, BridgeState> };
const gStates = globalThis as GlobalWithBridgeStates;
const states: Map<AccountKey, BridgeState> = gStates[statesKey] ?? (gStates[statesKey] = new Map());

function stateFor(accountKey: AccountKey): BridgeState {
  let state = states.get(accountKey);
  if (!state) {
    state = {
      started: false,
      bridgeConnected: false,
      lastError: null,
      lastStateOkAt: null,
      lastUpdateAt: null,
      account: undefined,
      positions: [],
      specs: new Map(),
      tradingInfo: new Map(),
      dealBaselineTaken: false,
      seenDeals: new Set(),
      trailing: new Map(),
      timers: [],
      inFlight: new Set(),
    };
    states.set(accountKey, state);
  }
  return state;
}

/** Runs `task` unless the previous run of the same named loop is still in flight -- a slow
 * bridge must never stack overlapping polls of the same kind behind each other. */
function every(state: BridgeState, name: string, intervalMs: number, task: () => Promise<void>): void {
  const run = () => {
    if (state.inFlight.has(name)) return;
    state.inFlight.add(name);
    task()
      .catch((error: unknown) => {
        state.lastError = error instanceof Error ? error.message : String(error);
      })
      .finally(() => state.inFlight.delete(name));
  };
  run();
  state.timers.push(setInterval(run, intervalMs));
}

export function bridgeCandleSource(accountKey: AccountKey): HistoricalCandleSource {
  return {
    async getHistoricalCandles(symbol: string, timeframe: string, startTime?: Date, limit = 300): Promise<HistoricalCandle[]> {
      // Within a minute of now means "the latest bars" -- the bridge's cheaper
      // from-position path, which also includes the forming bar exactly like MetaApi does.
      const beforeMs = startTime && Date.now() - startTime.getTime() > 60_000 ? startTime.getTime() : undefined;
      const candles = await bridgeClient.candles(accountKey, symbol, timeframe, Math.min(Math.max(limit, 1), 5000), beforeMs);
      return candles.map((c) => ({ ...c, time: new Date(c.time) }));
    },
  };
}

async function refreshSpecs(accountKey: AccountKey): Promise<void> {
  const state = stateFor(accountKey);
  for (const pair of PAIRS) {
    const symbol = brokerSymbol(pair);
    try {
      state.specs.set(symbol, await bridgeClient.symbolSpec(accountKey, symbol));
      state.tradingInfo.set(symbol, await bridgeClient.symbolTradingInfo(accountKey, symbol));
    } catch (error) {
      if (!state.specs.has(symbol)) {
        console.error(
          `[mt5-bridge] ${accountKey}: no specification for ${symbol} (${pair}) -- this symbol name may not exist on this broker (check MT5_SYMBOL_SUFFIX):`,
          error instanceof Error ? error.message : error
        );
      }
    }
  }
}

async function pollPrices(accountKey: AccountKey): Promise<void> {
  const ticks = await bridgeClient.prices(accountKey, PAIRS.map(brokerSymbol));
  const state = stateFor(accountKey);
  if (ticks.length > 0) state.lastUpdateAt = Date.now();
  for (const tick of ticks) {
    const pair = pairForBrokerSymbol(tick.symbol);
    if (!pair) continue;
    priceStore.set({ pair, bid: tick.bid, ask: tick.ask, time: tick.time });
    eventBus.publish({ type: "price", pair, bid: tick.bid, ask: tick.ask, time: tick.time });
  }
}

async function fetchState(accountKey: AccountKey): Promise<void> {
  const [account, positions] = await Promise.all([bridgeClient.account(accountKey), bridgeClient.positions(accountKey)]);
  const state = stateFor(accountKey);
  state.account = account;
  state.positions = positions;
  state.lastStateOkAt = Date.now();
  state.lastUpdateAt ??= state.lastStateOkAt;
}

async function pollState(accountKey: AccountKey): Promise<void> {
  await fetchState(accountKey);
  const state = stateFor(accountKey);
  const openIds = new Set(state.positions.map((p) => p.id));
  for (const id of state.trailing.keys()) if (!openIds.has(id)) state.trailing.delete(id);
  await applyTrailingStops(accountKey);
}

/**
 * MetaApi implements trailing stops server-side; MT5's own trailing stop lives inside the
 * desktop terminal's UI and isn't reachable through the Python API at all. This emulates
 * the same "RELATIVE_PRICE distance" contract positionManager.ts arms: on every state
 * poll, ratchet the stop toward price, never away from it. Held in memory only -- after a
 * restart the broker still holds whatever stop was last set (never worse than before),
 * it just stops ratcheting until positionManager re-arms it.
 */
async function applyTrailingStops(accountKey: AccountKey): Promise<void> {
  const state = stateFor(accountKey);
  for (const position of state.positions) {
    const distance = state.trailing.get(position.id);
    if (distance === undefined) continue;
    const point = state.specs.get(position.symbol)?.point ?? 0;
    const roundToPoint = (price: number) => (point > 0 ? Math.round(price / point) * point : price);
    const candidate = roundToPoint(position.direction === "long" ? position.currentPrice - distance : position.currentPrice + distance);
    const current = position.stopLoss;
    const improves =
      current === null ? true : position.direction === "long" ? candidate > current + point / 2 : candidate < current - point / 2;
    if (!improves) continue;
    const result = await bridgeClient.modifyPosition(accountKey, position.id, { stopLoss: candidate, takeProfit: position.takeProfit ?? undefined });
    if (result.success) position.stopLoss = candidate;
    else console.error(`[mt5-bridge] ${accountKey}: trailing stop update failed for ${position.id}: ${result.message ?? "unknown"}`);
  }
}

async function pollCandles(accountKey: AccountKey, hooks: BridgeHooks): Promise<void> {
  for (const pair of PAIRS) {
    for (const timeframe of hooks.signalTimeframes) {
      try {
        const candles = await bridgeClient.candles(accountKey, brokerSymbol(pair), timeframe, LIVE_CANDLE_BARS);
        // Oldest first -- a bar that closed must be finalized before the next bar's arrival
        // triggers its evaluation (see ingestCandle's own priorSeries snapshot).
        for (const candle of [...candles].sort((a, b) => a.time - b.time)) await hooks.ingestCandle(pair, timeframe, candle);
      } catch (error) {
        stateFor(accountKey).lastError = error instanceof Error ? error.message : String(error);
      }
    }
  }
}

async function pollDeals(accountKey: AccountKey, hooks: BridgeHooks): Promise<void> {
  const deals = await bridgeClient.recentDeals(accountKey, DEAL_LOOKBACK_MINUTES);
  const state = stateFor(accountKey);
  // Same role as MetaApi's `connection.synchronized` gate in onDealAdded: the first read
  // is history that already happened before this process started, never "just closed".
  if (!state.dealBaselineTaken) {
    for (const deal of deals) state.seenDeals.add(deal.dealId);
    state.dealBaselineTaken = true;
    return;
  }
  const equity = state.account?.equity;
  if (equity === undefined) return;
  for (const deal of [...deals].sort((a, b) => a.time - b.time)) {
    if (state.seenDeals.has(deal.dealId)) continue;
    state.seenDeals.add(deal.dealId);
    if (dealDedup.hasProcessed(deal.dealId)) continue;
    hooks.handleClosedDeal(accountKey, toClosedDealEvent(deal), equity);
  }
}

function toClosedDealEvent(deal: BridgeDeal): ClosedDealEvent {
  return {
    id: deal.dealId,
    positionId: deal.positionId,
    symbol: deal.symbol,
    profit: deal.profit,
    price: deal.price,
    reason: deal.reason,
    time: new Date(deal.time),
  };
}

async function pollHealth(accountKey: AccountKey): Promise<void> {
  const state = stateFor(accountKey);
  try {
    const health = await bridgeClient.health(accountKey);
    state.bridgeConnected = health.connected;
    state.lastError = health.lastError;
  } catch (error) {
    state.bridgeConnected = false;
    state.lastError = error instanceof Error ? error.message : String(error);
  }
}

/**
 * Starts every poll loop for this account. Never throws for an unreachable bridge or a
 * terminal that isn't logged in yet -- unlike a MetaApi connect(), there's no handshake to
 * fail: the loops keep retrying on their own, and getConnectionStatus honestly reports
 * "reconnecting" until real data flows. Idempotent.
 */
export async function startBridge(accountKey: AccountKey, hooks: BridgeHooks): Promise<void> {
  const state = stateFor(accountKey);
  if (state.started) return;
  state.started = true;

  await pollHealth(accountKey);
  if (!state.bridgeConnected) {
    console.error(`[mt5-bridge] ${accountKey}: bridge not connected to the broker yet (${state.lastError ?? "no detail"}) -- will keep retrying`);
  }

  every(state, "health", HEALTH_POLL_MS, () => pollHealth(accountKey));
  every(state, "specs", SPEC_REFRESH_MS, () => refreshSpecs(accountKey));
  every(state, "state", STATE_POLL_MS, () => pollState(accountKey));
  every(state, "deals", DEAL_POLL_MS, () => pollDeals(accountKey, hooks));
  if (hooks.isDataAccount(accountKey)) {
    every(state, "prices", PRICE_POLL_MS, () => pollPrices(accountKey));
    every(state, "candles", CANDLE_POLL_MS, () => pollCandles(accountKey, hooks));
    hooks.startCandleRefreshers(bridgeCandleSource(accountKey));
  }
  console.log(`[mt5-bridge] ${accountKey}: polling ${PAIRS.join(", ")}`);
}

/** forceReconnect's bridge path: asks the bridge to re-run mt5.initialize() against its
 * terminal. The poll loops themselves never need rebuilding -- they're stateless HTTP. */
export async function reconnectBridge(accountKey: AccountKey): Promise<void> {
  const state = stateFor(accountKey);
  state.lastStateOkAt = null;
  await bridgeClient.reconnect(accountKey);
  await pollHealth(accountKey);
  if (!state.bridgeConnected) throw new Error(state.lastError ?? "bridge still not connected after reconnect");
}

export function bridgeConnectionStatus(accountKey: AccountKey): { status: "live" | "reconnecting" | "disconnected"; lastUpdateAt: number | null } {
  const state = stateFor(accountKey);
  if (!state.started) return { status: "disconnected", lastUpdateAt: state.lastUpdateAt };
  const fresh = state.lastStateOkAt !== null && Date.now() - state.lastStateOkAt < STALE_STATE_MS;
  return { status: state.bridgeConnected && fresh ? "live" : "reconnecting", lastUpdateAt: state.lastUpdateAt };
}

export function bridgeAccountInformation(accountKey: AccountKey): AccountInfo | undefined {
  return stateFor(accountKey).account;
}

export function bridgeSymbolSpecification(pair: Pair, accountKey: AccountKey): SymbolSpec | undefined {
  return stateFor(accountKey).specs.get(brokerSymbol(pair));
}

export function bridgeSymbolTradingInfo(pair: Pair, accountKey: AccountKey): { tradeMode: string | undefined; stopsLevel: number } | undefined {
  return stateFor(accountKey).tradingInfo.get(brokerSymbol(pair));
}

/** Every open position on the account, including symbols outside PAIRS (risk limits count them). */
export function bridgeRawPositionIds(accountKey: AccountKey): string[] {
  return stateFor(accountKey).positions.map((p) => p.id);
}

export function bridgeOpenPositions(accountKey: AccountKey): OpenPosition[] {
  const result: OpenPosition[] = [];
  for (const raw of stateFor(accountKey).positions) {
    const pair = pairForBrokerSymbol(raw.symbol);
    if (!pair) continue;
    result.push({
      id: raw.id,
      pair,
      direction: raw.direction,
      lots: raw.lots,
      openPrice: raw.openPrice,
      currentPrice: raw.currentPrice,
      stopLoss: raw.stopLoss ?? undefined,
      takeProfit: raw.takeProfit ?? undefined,
      profit: raw.profit,
      clientId: raw.clientId ?? undefined,
    });
  }
  return result;
}

export function setBridgeTrailingStop(accountKey: AccountKey, positionId: string, distance: number | undefined): void {
  const trailing = stateFor(accountKey).trailing;
  if (distance === undefined || !(distance > 0)) trailing.delete(positionId);
  else trailing.set(positionId, distance);
}

/** After a successful order/modify/close, refresh positions right away rather than waiting
 * up to STATE_POLL_MS -- callers (positionManager, the dashboard) read straight back. */
export async function refreshBridgeStateNow(accountKey: AccountKey): Promise<void> {
  try {
    await fetchState(accountKey);
  } catch {
    // the regular poll loop will catch up
  }
}
