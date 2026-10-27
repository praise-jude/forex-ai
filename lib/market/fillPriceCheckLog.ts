import { randomUUID } from "node:crypto";
import { retryingInsert } from "../db/retryingInsert";
import { fillPriceCheckLog } from "../db/tradingSchema";
import type { AccountKey, Pair } from "./types";

/**
 * Durable evidence log for metaApiConnection.ts's waitForOpenedPosition -- see
 * fillPriceCheckLog's own schema doc comment (lib/db/tradingSchema.ts) for why this
 * exists: a console-log-only diagnostic already caught one real fill, but the evidence
 * was gone before anyone could read it -- a deploy in between tore down the container,
 * and Railway only keeps the current one's logs. This survives that.
 *
 * Fire-and-forget (with retries, see retryingInsert.ts) -- a failed insert must never
 * affect order placement, which has already completed by the time this is called.
 * No-ops silently when DATABASE_URL isn't set.
 */
export function recordFillPriceCheck(input: {
  account: AccountKey;
  pair: Pair;
  direction: "long" | "short";
  requestedEntry: number;
  brokerPositionId: string | undefined;
  found: boolean;
  attempts: number;
  openPrice: number | null;
  presentPositionIds: (string | number)[] | null;
}): void {
  const { brokerPositionId, ...rest } = input;
  // Retried on failure rather than dropped -- see retryingInsert.ts.
  retryingInsert("fillPriceCheckLog", fillPriceCheckLog, [{ id: randomUUID(), createdAt: new Date(), brokerPositionId: brokerPositionId ?? null, ...rest }]);
}
