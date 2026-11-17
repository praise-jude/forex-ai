import type { OpenPosition, Pair } from "./types";

/**
 * Helpers that stop a London/NY breakout from being lost to a MetaApi connection blip
 * (2026-11-17 logs: "lost connection xhr post error", 502s, "Socket does not have mapped
 * wrapper"). Before this, any such error marked the signal rejected for good -- the signal id
 * was already reserved, so nothing ever tried again.
 *
 * Two failure shapes need different handling:
 *  - NO_CONNECTION: the order was never sent. Always safe to wait and send.
 *  - LOST_REPLY: the order may or may not have reached the broker. Never resend blindly (that
 *    could double the position); look for the position first, and only resend if it's absent.
 */

/** The order never left this server. */
export const NO_CONNECTION = /no active metaapi connection|socket does not have mapped wrapper|failed to connect/i;
/** The request was sent but the reply was lost, so the order may have filled. */
export const LOST_REPLY = /not connected to broker|timed? ?out|timeout|xhr (poll|post) error|transporterror|\b50[234]\b|econnreset|socket hang up/i;

export type RetryClass = "no_connection" | "lost_reply" | "definitive";

/** A definitive broker "no" (invalid stops, no money, market closed) is never retried. */
export function classifyOrderError(message: string): RetryClass {
  if (NO_CONNECTION.test(message)) return "no_connection";
  if (LOST_REPLY.test(message)) return "lost_reply";
  return "definitive";
}

const sameLevel = (a: number | undefined, b: number) => a !== undefined && Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b));

export interface SentOrder {
  pair: Pair;
  direction: "long" | "short";
  lots: number;
  stopLoss: number;
  takeProfit: number;
}

/**
 * The position that a possibly-lost order opened: same pair, direction, lots, stop and target,
 * and not one that was already open before the first attempt (`knownIds`).
 */
export function findOpenedByOrder(order: SentOrder, positions: OpenPosition[], knownIds: ReadonlySet<string>): OpenPosition | undefined {
  return positions.find(
    (p) =>
      !knownIds.has(p.id) &&
      p.pair === order.pair &&
      p.direction === order.direction &&
      Math.abs(p.lots - order.lots) < 1e-9 &&
      sameLevel(p.stopLoss, order.stopLoss) &&
      sameLevel(p.takeProfit, order.takeProfit)
  );
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Polls `get` until it returns a value or `timeoutMs` passes. */
export async function waitFor<T>(get: () => T | undefined, timeoutMs: number, intervalMs = 1000): Promise<T | undefined> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = get();
    if (value !== undefined) return value;
    if (Date.now() >= deadline) return undefined;
    await sleep(intervalMs);
  }
}
