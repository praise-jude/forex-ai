import type { SymbolSpec } from "../market/types";
import type { Region } from "./pilotModel";

/**
 * A small, stateless MetaApi REST client for member accounts. It opens no streaming connection (a member's
 * account would cost memory for as long as it is connected); each call is one HTTPS request with the member's
 * own token. The member's token is passed in per call and never logged.
 */

export interface MemberCreds {
  accountId: string;
  token: string;
  region: Region;
}

export class MetaApiRestError extends Error {
  constructor(
    message: string,
    readonly status?: number
  ) {
    super(message);
  }
}

type Fetch = typeof fetch;

export const clientBase = (region: Region) => `https://mt-client-api-v1.${region}-a.agiliumtrade.ai`;

async function call<T>(creds: MemberCreds, path: string, init: RequestInit | undefined, doFetch: Fetch): Promise<T> {
  let res: Response;
  try {
    res = await doFetch(`${clientBase(creds.region)}/users/current/accounts/${creds.accountId}${path}`, {
      ...init,
      headers: { "auth-token": creds.token, "Content-Type": "application/json", ...(init?.headers ?? {}) },
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new MetaApiRestError("Could not reach MetaApi.");
  }
  const body = (await res.json().catch(() => null)) as (T & { message?: string }) | null;
  if (!res.ok) throw new MetaApiRestError(body?.message ?? `MetaApi answered ${res.status}.`, res.status);
  if (body === null) throw new MetaApiRestError("MetaApi sent an empty answer.");
  return body;
}

export interface MemberAccountInfo {
  server: string;
  balance: number;
  equity: number;
  currency: string;
  tradeAllowed: boolean;
}

export async function getAccountInformation(creds: MemberCreds, doFetch: Fetch = fetch): Promise<MemberAccountInfo> {
  const r = await call<{ server?: string; balance?: number; equity?: number; currency?: string; tradeAllowed?: boolean }>(creds, "/account-information", undefined, doFetch);
  if (typeof r.balance !== "number" || typeof r.equity !== "number") throw new MetaApiRestError("MetaApi has not synchronised this account yet. Wait for it to show Connected and try again.");
  return { server: r.server ?? "", balance: r.balance, equity: r.equity, currency: r.currency ?? "", tradeAllowed: r.tradeAllowed !== false };
}

export async function getSymbolSpec(creds: MemberCreds, symbol: string, doFetch: Fetch = fetch): Promise<SymbolSpec> {
  const r = await call<{ contractSize?: number; volumeStep?: number; minVolume?: number; maxVolume?: number; point?: number; tickSize?: number }>(
    creds,
    `/symbols/${encodeURIComponent(symbol)}/specification`,
    undefined,
    doFetch
  );
  if (!r.contractSize || !r.volumeStep || !r.minVolume || !r.maxVolume) throw new MetaApiRestError(`MetaApi has no usable specification for ${symbol}.`);
  return { contractSize: r.contractSize, volumeStep: r.volumeStep, volumeMin: r.minVolume, volumeMax: r.maxVolume, point: r.point ?? r.tickSize ?? 0 };
}

export interface MemberOrder {
  symbol: string;
  direction: "long" | "short";
  volume: number;
  stopLoss: number;
  takeProfit: number;
  comment: string;
}

/** MetaTrader return codes that mean the order was accepted (10008 placed, 10009 done). */
export const ACCEPTED_CODES: ReadonlySet<number> = new Set([10008, 10009]);

export async function placeMarketOrder(creds: MemberCreds, order: MemberOrder, doFetch: Fetch = fetch): Promise<{ orderId?: string; positionId?: string }> {
  const r = await call<{ numericCode?: number; stringCode?: string; message?: string; orderId?: string; positionId?: string }>(
    creds,
    "/trade",
    {
      method: "POST",
      body: JSON.stringify({
        actionType: order.direction === "long" ? "ORDER_TYPE_BUY" : "ORDER_TYPE_SELL",
        symbol: order.symbol,
        volume: order.volume,
        stopLoss: order.stopLoss,
        takeProfit: order.takeProfit,
        comment: order.comment.slice(0, 26),
      }),
    },
    doFetch
  );
  if (typeof r.numericCode !== "number" || !ACCEPTED_CODES.has(r.numericCode)) {
    throw new MetaApiRestError(`The broker refused the order: ${r.stringCode ?? r.numericCode ?? "unknown"}${r.message ? ` (${r.message})` : ""}`);
  }
  return { orderId: r.orderId, positionId: r.positionId };
}

/** Closed-deal history between two instants (MetaApi caps the window, so ask month by month). */
export async function getHistoryDeals(creds: MemberCreds, fromMs: number, toMs: number, doFetch: Fetch = fetch): Promise<import("./feeModel").Deal[]> {
  const r = await call<{ deals?: import("./feeModel").Deal[] } | import("./feeModel").Deal[]>(
    creds,
    `/history-deals/time/${new Date(fromMs).toISOString()}/${new Date(toMs).toISOString()}`,
    undefined,
    doFetch
  );
  return Array.isArray(r) ? r : (r.deals ?? []);
}
