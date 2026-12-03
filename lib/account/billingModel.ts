import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * The money rules for customer subscriptions, kept free of database and network code so they can be tested.
 *
 * How it works: a customer pays once through Paystack's hosted checkout and that buys ACCESS_DAYS days
 * (30). Each payment extends "paid until" from whichever is later, now or the current paid-until, so paying
 * early never loses days. When the time runs out (plus a few days of grace) access stops until they pay again.
 * There is no card stored here and no automatic re-charge: the customer renews by paying again.
 *
 * Billing is OFF until PAYSTACK_SECRET_KEY is set, so nothing is gated or charged by accident.
 */

export const ACCESS_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface BillingConfig {
  enabled: boolean;
  /** Price in whole units of the currency (200 means $200 or N200). */
  price: number;
  currency: string;
  graceDays: number;
  /** Shown to customers only; the app cannot see their broker balance, so this is a statement, not a check. */
  minBalanceText: string;
}

export function readBillingConfig(env: Record<string, string | undefined> = process.env): BillingConfig {
  const num = (v: string | undefined, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };
  const price = num(env.BILLING_PRICE, 200);
  return {
    enabled: Boolean(env.PAYSTACK_SECRET_KEY?.trim()) && price > 0,
    price,
    currency: (env.BILLING_CURRENCY?.trim() || "USD").toUpperCase(),
    graceDays: num(env.BILLING_GRACE_DAYS, 3),
    minBalanceText: env.BILLING_MIN_BALANCE_TEXT?.trim() || "",
  };
}

/** Paystack takes the smallest unit (cents, kobo), so $200 is 20000. */
export function toMinorUnits(price: number): number {
  return Math.round(price * 100);
}

export type BillingStatus = "none" | "active" | "past_due";

export interface BillingRecord {
  /** Epoch ms until which the customer has paid access. 0 when they never paid. */
  paidUntil: number;
  lastPaymentAt: number;
  /** Paystack references already counted, so a repeated webhook can never add days twice. */
  references: string[];
}

export const EMPTY_BILLING: BillingRecord = { paidUntil: 0, lastPaymentAt: 0, references: [] };

export function parseBilling(raw: string | null | undefined): BillingRecord {
  if (!raw) return { ...EMPTY_BILLING, references: [] };
  try {
    const v = JSON.parse(raw) as Partial<BillingRecord>;
    return {
      paidUntil: typeof v.paidUntil === "number" ? v.paidUntil : 0,
      lastPaymentAt: typeof v.lastPaymentAt === "number" ? v.lastPaymentAt : 0,
      references: Array.isArray(v.references) ? v.references.filter((r): r is string => typeof r === "string").slice(-50) : [],
    };
  } catch {
    return { ...EMPTY_BILLING, references: [] };
  }
}

/** Has paid access (including the grace days after it runs out). */
export function hasAccess(record: BillingRecord, now: number, graceDays: number): boolean {
  return record.paidUntil > 0 && now <= record.paidUntil + graceDays * DAY_MS;
}

export function billingStatus(record: BillingRecord, now: number, graceDays: number): BillingStatus {
  if (record.paidUntil <= 0) return "none";
  return hasAccess(record, now, graceDays) ? "active" : "past_due";
}

/** Adds days to a customer's paid-until. Used for a verified payment and for the owner's free grants. */
export function extendAccess(record: BillingRecord, days: number, now: number, reference?: string): BillingRecord {
  const from = Math.max(now, record.paidUntil);
  return {
    paidUntil: from + days * DAY_MS,
    lastPaymentAt: now,
    references: reference ? [...record.references, reference].slice(-50) : record.references,
  };
}

export type PaymentCheck = { ok: true } | { ok: false; reason: string };

/** A webhook only counts if it is a successful charge for the right amount and currency, once. */
export function checkPayment(
  event: { event?: string; data?: { status?: string; reference?: string; amount?: number; currency?: string } },
  config: BillingConfig,
  record: BillingRecord
): PaymentCheck {
  if (event.event !== "charge.success") return { ok: false, reason: "not a successful charge" };
  const d = event.data;
  if (!d || d.status !== "success" || typeof d.reference !== "string" || !d.reference) return { ok: false, reason: "payment is not marked successful" };
  if (d.currency?.toUpperCase() !== config.currency) return { ok: false, reason: "wrong currency" };
  // A customer cannot pay a smaller amount and still get the days.
  if (typeof d.amount !== "number" || d.amount < toMinorUnits(config.price)) return { ok: false, reason: "amount is less than the price" };
  if (record.references.includes(d.reference)) return { ok: false, reason: "this payment was already counted" };
  return { ok: true };
}

/** Paystack signs the raw body with HMAC SHA-512 using the secret key and sends it in x-paystack-signature. */
export function verifyPaystackSignature(rawBody: string, header: string | null, secret: string): boolean {
  if (!header || !secret) return false;
  const expected = createHmac("sha512", secret).update(rawBody).digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(header.trim().toLowerCase(), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** A fresh, unguessable reference that also carries the customer id back to us in the webhook. */
export function newReference(userId: string, now: number, random: string): string {
  return `fx_${userId.slice(0, 8)}_${now.toString(36)}_${random}`;
}
