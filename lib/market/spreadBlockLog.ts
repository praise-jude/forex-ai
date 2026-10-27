import { randomUUID } from "node:crypto";
import { retryingInsert } from "../db/retryingInsert";
import { spreadBlockLog } from "../db/tradingSchema";
import type { AccountKey, ConfidenceTier, Pair } from "./types";

/**
 * Durable evidence log for riskManager.ts's checkSpread gate -- see spreadBlockLog's own
 * schema doc comment (lib/db/tradingSchema.ts) for why this exists: maxSpreadFractionOfStop
 * was raised on engineering judgment alone (2026-09-12), since this specific gate can
 * never be backtested against real historical spread data. Every real block, going
 * forward, is what eventually turns that judgment call into an evidence-based one.
 *
 * Fire-and-forget (with retries, see retryingInsert.ts) -- a failed insert must never
 * affect the real execution decision, which has already been made by the time this is
 * called. No-ops silently when DATABASE_URL isn't set.
 */
export function recordSpreadBlock(input: {
  account: AccountKey;
  pair: Pair;
  direction: "long" | "short";
  tier: ConfidenceTier;
  confidence: number;
  spread: number;
  stopDistance: number;
  maxSpreadFractionOfStop: number;
}): void {
  // Retried on failure rather than dropped -- see retryingInsert.ts.
  retryingInsert("spreadBlockLog", spreadBlockLog, [{ id: randomUUID(), createdAt: new Date(), ...input }]);
}
