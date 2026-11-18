/**
 * The one thing seedHistory.ts, higherTimeframeRefresh.ts and metaApiConnection.ts's REST
 * refreshers actually need from a broker account: "give me `limit` candles ending at
 * `startTime`". MetaApi's MetatraderAccount satisfies this structurally (it's a subset of
 * its real getHistoricalCandles signature), and so does the MT5 bridge's own adapter (see
 * backends/mt5Bridge/bridgeConnection.ts) -- which is what lets every REST-candle path in
 * this app run unchanged on either backend, instead of each growing its own bridge branch.
 */
export interface HistoricalCandle {
  time: Date;
  open: number;
  high: number;
  low: number;
  close: number;
  tickVolume: number;
}

export interface HistoricalCandleSource {
  getHistoricalCandles(symbol: string, timeframe: string, startTime?: Date, limit?: number): Promise<HistoricalCandle[]>;
}

// --- Account-wide limiter for historical-candle REST requests ---------------------------
// MetaApi allows only 5 concurrent historical-market-data requests per ACCOUNT (production
// logs 2026-11-16: "concurrentRequestCount: 7"). seedHistory, higherTimeframeRefresh, the
// downgraded-pair and stale-pair pollers and the on-demand M5 fetch each capped their OWN
// concurrency, but they all run at the same time, so together they blew the limit -- and
// the failures hit the per-minute 15m polls that REDUCED_CANDLE_PAIRS (AUD/USD, AUD/JPY,
// USD/CAD, USOIL) depend on for London breakout bars, so a breakout bar arrived late and
// was skipped for the day. Every runtime caller now goes through this one queue: at most
// MAX_CONCURRENT_HISTORICAL in flight (a margin under the real limit of 5), and "high"
// requests (15m/30m signal bars, decision-time checks) jump ahead of background seeding.

export const MAX_CONCURRENT_HISTORICAL = 3;

export type HistoricalPriority = "high" | "normal";

interface LimiterState {
  active: number;
  high: Array<() => void>;
  normal: Array<() => void>;
}

const limiterKey = Symbol.for("forex-ai.historicalCandleLimiter");
type GlobalWithLimiter = typeof globalThis & { [limiterKey]?: LimiterState };
const gl = globalThis as GlobalWithLimiter;
const limiter: LimiterState = gl[limiterKey] ?? (gl[limiterKey] = { active: 0, high: [], normal: [] });

function releaseSlot(): void {
  const next = limiter.high.shift() ?? limiter.normal.shift();
  // Hand the slot straight to the next waiter (active unchanged) or free it.
  if (next) next();
  else limiter.active--;
}

async function acquireSlot(priority: HistoricalPriority): Promise<void> {
  if (limiter.active < MAX_CONCURRENT_HISTORICAL) {
    limiter.active++;
    return;
  }
  // The slot is handed over directly (active is not decremented/incremented), so a waiter
  // can never be overtaken by a new arrival.
  await new Promise<void>((resolve) => (priority === "high" ? limiter.high : limiter.normal).push(resolve));
}

/** Same as account.getHistoricalCandles, but queued behind the account-wide limit above. */
export async function limitedGetHistoricalCandles(
  account: HistoricalCandleSource,
  symbol: string,
  timeframe: string,
  startTime?: Date,
  limit?: number,
  priority: HistoricalPriority = "normal"
): Promise<HistoricalCandle[]> {
  await acquireSlot(priority);
  try {
    return await account.getHistoricalCandles(symbol, timeframe, startTime, limit);
  } finally {
    releaseSlot();
  }
}

/** Test-only. */
export function historicalLimiterStateForTests(): { active: number; queued: number } {
  return { active: limiter.active, queued: limiter.high.length + limiter.normal.length };
}
