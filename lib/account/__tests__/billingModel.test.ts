import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  ACCESS_DAYS,
  EMPTY_BILLING,
  billingStatus,
  checkPayment,
  extendAccess,
  hasAccess,
  parseBilling,
  readBillingConfig,
  toMinorUnits,
  verifyPaystackSignature,
} from "../billingModel";

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const config = readBillingConfig({ PAYSTACK_SECRET_KEY: "sk_test_x", BILLING_PRICE: "200", BILLING_CURRENCY: "usd", BILLING_GRACE_DAYS: "3" });

describe("readBillingConfig", () => {
  it("is off without a Paystack key, so nothing is gated or charged by accident", () => {
    expect(readBillingConfig({}).enabled).toBe(false);
    expect(readBillingConfig({ PAYSTACK_SECRET_KEY: "  " }).enabled).toBe(false);
  });
  it("defaults to $200, USD and 3 grace days, and reads overrides", () => {
    const c = readBillingConfig({ PAYSTACK_SECRET_KEY: "k" });
    expect(c).toMatchObject({ enabled: true, price: 200, currency: "USD", graceDays: 3 });
    expect(readBillingConfig({ PAYSTACK_SECRET_KEY: "k", BILLING_PRICE: "50000", BILLING_CURRENCY: "ngn", BILLING_GRACE_DAYS: "0" })).toMatchObject({
      price: 50000,
      currency: "NGN",
      graceDays: 0,
    });
  });
  it("ignores nonsense numbers and stays off for a zero price", () => {
    expect(readBillingConfig({ PAYSTACK_SECRET_KEY: "k", BILLING_PRICE: "abc" }).price).toBe(200);
    expect(readBillingConfig({ PAYSTACK_SECRET_KEY: "k", BILLING_PRICE: "0" }).enabled).toBe(false);
  });
});

describe("toMinorUnits", () => {
  it("converts to cents/kobo", () => {
    expect(toMinorUnits(200)).toBe(20000);
    expect(toMinorUnits(19.99)).toBe(1999);
  });
});

describe("access and extending it", () => {
  it("a customer who never paid has no access", () => {
    expect(hasAccess(EMPTY_BILLING, NOW, 3)).toBe(false);
    expect(billingStatus(EMPTY_BILLING, NOW, 3)).toBe("none");
  });
  it("a payment buys 30 days from now", () => {
    const r = extendAccess(EMPTY_BILLING, ACCESS_DAYS, NOW, "ref1");
    expect(r.paidUntil).toBe(NOW + 30 * DAY);
    expect(hasAccess(r, NOW + 29 * DAY, 3)).toBe(true);
  });
  it("paying early adds to the remaining time instead of losing it", () => {
    const first = extendAccess(EMPTY_BILLING, 30, NOW, "a");
    const second = extendAccess(first, 30, NOW + 10 * DAY, "b");
    expect(second.paidUntil).toBe(NOW + 60 * DAY);
  });
  it("paying after it ran out starts from now, not from the old date", () => {
    const first = extendAccess(EMPTY_BILLING, 30, NOW, "a");
    const late = extendAccess(first, 30, NOW + 100 * DAY, "b");
    expect(late.paidUntil).toBe(NOW + 130 * DAY);
  });
  it("keeps access during the grace days, then goes past_due", () => {
    const r = extendAccess(EMPTY_BILLING, 30, NOW);
    expect(billingStatus(r, NOW + 32 * DAY, 3)).toBe("active");
    expect(billingStatus(r, NOW + 34 * DAY, 3)).toBe("past_due");
  });
});

describe("checkPayment", () => {
  const ok = { event: "charge.success", data: { status: "success", reference: "r1", amount: 20000, currency: "USD" } };
  it("accepts a successful charge of the right amount and currency", () => {
    expect(checkPayment(ok, config, EMPTY_BILLING)).toEqual({ ok: true });
  });
  it("accepts a larger amount but not a smaller one", () => {
    expect(checkPayment({ ...ok, data: { ...ok.data, amount: 25000 } }, config, EMPTY_BILLING).ok).toBe(true);
    expect(checkPayment({ ...ok, data: { ...ok.data, amount: 19999 } }, config, EMPTY_BILLING).ok).toBe(false);
  });
  it("rejects the wrong currency, failed status and other events", () => {
    expect(checkPayment({ ...ok, data: { ...ok.data, currency: "NGN" } }, config, EMPTY_BILLING).ok).toBe(false);
    expect(checkPayment({ ...ok, data: { ...ok.data, status: "failed" } }, config, EMPTY_BILLING).ok).toBe(false);
    expect(checkPayment({ ...ok, event: "charge.failed" }, config, EMPTY_BILLING).ok).toBe(false);
  });
  it("never counts the same payment twice", () => {
    const counted = extendAccess(EMPTY_BILLING, 30, NOW, "r1");
    const again = checkPayment(ok, config, counted);
    expect(again.ok).toBe(false);
  });
});

describe("verifyPaystackSignature", () => {
  const secret = "sk_test_secret";
  const body = JSON.stringify({ event: "charge.success" });
  const sig = createHmac("sha512", secret).update(body).digest("hex");
  it("accepts the right signature", () => {
    expect(verifyPaystackSignature(body, sig, secret)).toBe(true);
  });
  it("rejects a wrong, missing or tampered signature", () => {
    expect(verifyPaystackSignature(body, "0".repeat(128), secret)).toBe(false);
    expect(verifyPaystackSignature(body, null, secret)).toBe(false);
    expect(verifyPaystackSignature(body + " ", sig, secret)).toBe(false);
    expect(verifyPaystackSignature(body, sig, "")).toBe(false);
  });
});

describe("parseBilling", () => {
  it("falls back to empty for missing or broken data", () => {
    expect(parseBilling(null)).toEqual(EMPTY_BILLING);
    expect(parseBilling("{bad")).toEqual(EMPTY_BILLING);
  });
  it("reads a saved record back", () => {
    const saved = { paidUntil: 5, lastPaymentAt: 4, references: ["a"] };
    expect(parseBilling(JSON.stringify(saved))).toEqual(saved);
  });
});
