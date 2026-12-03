import { eq, like } from "drizzle-orm";
import { getOptionalDb } from "../db/optionalClient";
import { engineModeState } from "../db/tradingSchema";
import { loadSetup } from "./customerSetup";
import {
  ACCESS_DAYS,
  billingStatus,
  checkPayment,
  extendAccess,
  hasAccess,
  parseBilling,
  readBillingConfig,
  type BillingConfig,
  type BillingRecord,
  type BillingStatus,
} from "./billingModel";

/**
 * Database side of customer billing: one small JSON row per customer in engine_mode_state (the same
 * no-migration approach as customerSetup.ts). The rules are in billingModel.ts.
 */

const ROW_PREFIX = "customer_billing:";
const rowId = (userId: string) => `${ROW_PREFIX}${userId}`;

export async function loadBilling(userId: string): Promise<BillingRecord> {
  const db = getOptionalDb();
  if (!db) return parseBilling(null);
  const rows = await db.select().from(engineModeState).where(eq(engineModeState.id, rowId(userId))).limit(1);
  return parseBilling(rows[0]?.mode);
}

export async function loadAllBilling(): Promise<Map<string, BillingRecord>> {
  const out = new Map<string, BillingRecord>();
  const db = getOptionalDb();
  if (!db) return out;
  const rows = await db.select().from(engineModeState).where(like(engineModeState.id, `${ROW_PREFIX}%`));
  for (const row of rows) out.set(row.id.slice(ROW_PREFIX.length), parseBilling(row.mode));
  return out;
}

async function saveBilling(userId: string, record: BillingRecord, now: number): Promise<void> {
  const db = getOptionalDb();
  if (!db) throw new Error("No database is configured.");
  const row = { id: rowId(userId), mode: JSON.stringify(record), updatedAt: new Date(now) };
  await db.insert(engineModeState).values(row).onConflictDoUpdate({ target: engineModeState.id, set: row });
}

// One change at a time per customer, so two webhooks for the same payment cannot both add the days.
const queues = new Map<string, Promise<unknown>>();
function serialized<T>(userId: string, work: () => Promise<T>): Promise<T> {
  const next = (queues.get(userId) ?? Promise.resolve()).then(work, work);
  queues.set(userId, next.catch(() => undefined));
  return next;
}

/** Applies a Paystack webhook event for a customer. Returns what happened so the route can log it. */
export function applyPaymentEvent(
  userId: string,
  event: Parameters<typeof checkPayment>[0],
  config: BillingConfig,
  now: number = Date.now()
): Promise<{ applied: boolean; reason?: string }> {
  return serialized(userId, async () => {
    const record = await loadBilling(userId);
    const check = checkPayment(event, config, record);
    if (!check.ok) return { applied: false, reason: check.reason };
    await saveBilling(userId, extendAccess(record, ACCESS_DAYS, now, event.data!.reference), now);
    return { applied: true };
  });
}

/** The owner's free days (a gift, a pilot member, a refund remedy). */
export function grantFreeDays(userId: string, days: number, now: number = Date.now()): Promise<BillingRecord> {
  return serialized(userId, async () => {
    const next = extendAccess(await loadBilling(userId), days, now);
    await saveBilling(userId, next, now);
    return next;
  });
}

export interface CustomerAccess {
  /** Billing is on and this customer is not allowed in yet. */
  blocked: boolean;
  status: BillingStatus | "free";
  paidUntil: number;
}

/**
 * Whether a customer may see the paid trade ideas. With billing off everyone may. VIP customers are free for
 * good. Everyone else needs paid time (or the owner's free days) that has not run out, plus the grace days.
 */
export async function customerAccess(userId: string, now: number = Date.now(), config: BillingConfig = readBillingConfig()): Promise<CustomerAccess> {
  if (!config.enabled) return { blocked: false, status: "free", paidUntil: 0 };
  if ((await loadSetup(userId)).tier === "vip") return { blocked: false, status: "free", paidUntil: 0 };
  const record = await loadBilling(userId);
  return {
    blocked: !hasAccess(record, now, config.graceDays),
    status: billingStatus(record, now, config.graceDays),
    paidUntil: record.paidUntil,
  };
}
