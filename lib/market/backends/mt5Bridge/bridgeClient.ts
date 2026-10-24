import type { AccountKey, Candle, SymbolSpec } from "../../types";

/**
 * Thin HTTP client for the self-hosted MT5 bridge (mt5-bridge/main.py). Every response
 * shape here mirrors that service's Pydantic models field-for-field (see models.py's own
 * doc comment) -- no translation layer, so the two can't silently drift apart.
 *
 * One bridge process per account, never shared (the runbook's "never point one terminal
 * instance at both demo and live" rule): live reads MT5_BRIDGE_URL/MT5_BRIDGE_SECRET,
 * demo reads MT5_DEMO_BRIDGE_URL/MT5_DEMO_BRIDGE_SECRET -- same per-account env-var
 * posture as metaApiConnection.ts's own ACCOUNT_ENV_VARS.
 */
export const BRIDGE_ENV_VARS: Record<AccountKey, { url: string; secret: string }> = {
  live: { url: "MT5_BRIDGE_URL", secret: "MT5_BRIDGE_SECRET" },
  demo: { url: "MT5_DEMO_BRIDGE_URL", secret: "MT5_DEMO_BRIDGE_SECRET" },
};

export function isBridgeConfigured(accountKey: AccountKey): boolean {
  const vars = BRIDGE_ENV_VARS[accountKey];
  return Boolean(process.env[vars.url] && process.env[vars.secret]);
}

export interface BridgeHealth {
  connected: boolean;
  login: number;
  server: string;
  lastError: string | null;
}

export interface BridgeAccount {
  balance: number;
  equity: number;
  freeMargin: number;
  margin: number;
  tradeAllowed: boolean;
}

export interface BridgePosition {
  id: string;
  symbol: string;
  direction: "long" | "short";
  lots: number;
  openPrice: number;
  currentPrice: number;
  stopLoss: number | null;
  takeProfit: number | null;
  profit: number;
  clientId: string | null;
}

export interface BridgePriceTick {
  symbol: string;
  bid: number;
  ask: number;
  time: number;
}

export interface BridgeDeal {
  dealId: string;
  positionId: string;
  symbol: string;
  profit: number;
  time: number;
  volume: number;
  price: number;
  reason: string;
}

export interface BridgeTradeResult {
  success: boolean;
  filledEntry?: number | null;
  brokerPositionId?: string | null;
  brokerOrderId?: string | null;
  numericCode?: number | null;
  message?: string | null;
}

// Reads are local-network calls to a process on the same machine -- anything slower than
// this is a wedged terminal, and failing fast lets the poll loop's next tick retry instead
// of piling up requests behind a stuck one. Orders get longer: the broker round trip is
// real, and timing out mid-order would leave its outcome unknown.
const READ_TIMEOUT_MS = 8_000;
const TRADE_TIMEOUT_MS = 30_000;

export class BridgeError extends Error {
  constructor(
    message: string,
    readonly status?: number
  ) {
    super(message);
  }
}

async function request<T>(accountKey: AccountKey, path: string, init: { method?: "GET" | "POST"; body?: unknown; timeoutMs?: number } = {}): Promise<T> {
  const vars = BRIDGE_ENV_VARS[accountKey];
  const baseUrl = process.env[vars.url];
  const secret = process.env[vars.secret];
  if (!baseUrl || !secret) throw new BridgeError(`MT5 bridge not configured for ${accountKey} (${vars.url}/${vars.secret})`);

  let response: Response;
  try {
    response = await fetch(new URL(path, baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`), {
      method: init.method ?? "GET",
      headers: { Authorization: `Bearer ${secret}`, ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(init.timeoutMs ?? READ_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (error) {
    throw new BridgeError(`MT5 bridge (${accountKey}) unreachable: ${error instanceof Error ? error.message : String(error)}`);
  }

  if (!response.ok) {
    let detail = response.statusText;
    try {
      const body = (await response.json()) as { detail?: unknown };
      if (body.detail !== undefined) detail = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail);
    } catch {
      // non-JSON error body -- statusText is the best there is
    }
    throw new BridgeError(`MT5 bridge (${accountKey}) ${path} -> ${response.status}: ${detail}`, response.status);
  }
  return (await response.json()) as T;
}

export const bridgeClient = {
  health: (accountKey: AccountKey) => request<BridgeHealth>(accountKey, "health"),
  reconnect: (accountKey: AccountKey) => request<{ success: boolean }>(accountKey, "reconnect", { method: "POST", timeoutMs: TRADE_TIMEOUT_MS }),
  account: (accountKey: AccountKey) => request<BridgeAccount>(accountKey, "account"),
  positions: (accountKey: AccountKey) => request<BridgePosition[]>(accountKey, "positions"),
  symbolSpec: (accountKey: AccountKey, symbol: string) => request<SymbolSpec>(accountKey, `symbols/${encodeURIComponent(symbol)}/spec`),
  symbolTradingInfo: (accountKey: AccountKey, symbol: string) =>
    request<{ tradeMode: string; stopsLevel: number }>(accountKey, `symbols/${encodeURIComponent(symbol)}/trading-info`),
  prices: (accountKey: AccountKey, symbols: string[]) => request<BridgePriceTick[]>(accountKey, `prices?symbols=${encodeURIComponent(symbols.join(","))}`),
  candles: (accountKey: AccountKey, symbol: string, timeframe: string, count: number, beforeMs?: number) =>
    request<Candle[]>(
      accountKey,
      `candles?symbol=${encodeURIComponent(symbol)}&timeframe=${encodeURIComponent(timeframe)}&count=${count}${beforeMs !== undefined ? `&before=${beforeMs}` : ""}`
    ),
  recentDeals: (accountKey: AccountKey, lookbackMinutes: number) => request<BridgeDeal[]>(accountKey, `deals/recent?lookback_minutes=${lookbackMinutes}`),
  placeMarketOrder: (
    accountKey: AccountKey,
    body: { symbol: string; direction: "long" | "short"; lots: number; stopLoss: number; takeProfit: number; magic?: number; comment?: string }
  ) => request<BridgeTradeResult>(accountKey, "orders/market", { method: "POST", body, timeoutMs: TRADE_TIMEOUT_MS }),
  calculateMargin: (accountKey: AccountKey, body: { symbol: string; direction: "long" | "short"; lots: number; openPrice: number }) =>
    request<{ success: boolean; requiredMargin?: number | null; message?: string | null }>(accountKey, "orders/margin", { method: "POST", body }),
  modifyPosition: (accountKey: AccountKey, positionId: string, body: { stopLoss?: number; takeProfit?: number }) =>
    request<BridgeTradeResult>(accountKey, `positions/${encodeURIComponent(positionId)}/modify`, { method: "POST", body, timeoutMs: TRADE_TIMEOUT_MS }),
  closePosition: (accountKey: AccountKey, positionId: string) =>
    request<BridgeTradeResult>(accountKey, `positions/${encodeURIComponent(positionId)}/close`, { method: "POST", timeoutMs: TRADE_TIMEOUT_MS }),
  closePositionPartially: (accountKey: AccountKey, positionId: string, volume: number) =>
    request<BridgeTradeResult>(accountKey, `positions/${encodeURIComponent(positionId)}/close-partial`, {
      method: "POST",
      body: { volume },
      timeoutMs: TRADE_TIMEOUT_MS,
    }),
};
