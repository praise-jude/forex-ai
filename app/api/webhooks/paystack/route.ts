import { applyPaymentEvent } from "@/lib/account/billing";
import { readBillingConfig, verifyPaystackSignature } from "@/lib/account/billingModel";
import { findUserById } from "@/lib/account/users";
import { sendNotification } from "@/lib/market/pushNotifier";

export const runtime = "nodejs";

/**
 * Paystack tells us a payment succeeded. This is the ONLY place paid time is added for a payment: the
 * browser can never grant itself access. The body is checked against Paystack's signature first, then the
 * amount, currency and status are checked, and each payment counts once.
 */
export async function POST(request: Request) {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) return Response.json({ error: "billing not configured" }, { status: 503 });

  // The signature is over the exact raw text, so read it as text before parsing anything.
  const raw = await request.text();
  if (!verifyPaystackSignature(raw, request.headers.get("x-paystack-signature"), secret)) {
    return Response.json({ error: "bad signature" }, { status: 401 });
  }

  let event: { event?: string; data?: { status?: string; reference?: string; amount?: number; currency?: string; metadata?: { userId?: string } } };
  try {
    event = JSON.parse(raw);
  } catch {
    return Response.json({ error: "bad body" }, { status: 400 });
  }

  const userId = event.data?.metadata?.userId;
  if (event.event !== "charge.success") return Response.json({ ok: true, ignored: true }); // other events are fine, just not ours
  if (!userId || !(await findUserById(userId))) {
    console.error(`[billing] payment ${event.data?.reference ?? "?"} has no known customer`);
    return Response.json({ ok: true, ignored: true });
  }

  const result = await applyPaymentEvent(userId, event, readBillingConfig());
  if (result.applied) {
    console.log(`[billing] payment ${event.data?.reference} counted for customer ${userId.slice(0, 8)}`);
    void sendNotification({
      category: "risk_alert",
      title: "Forex AI: a customer paid",
      body: `A member paid for 30 days (${event.data?.currency} ${((event.data?.amount ?? 0) / 100).toFixed(2)}).`,
    });
  } else {
    console.log(`[billing] payment ${event.data?.reference ?? "?"} not applied: ${result.reason}`);
  }
  // Always 200 once the signature is good, so Paystack does not keep retrying a payment we have decided about.
  return Response.json({ ok: true });
}
