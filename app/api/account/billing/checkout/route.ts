import { randomBytes } from "node:crypto";
import { getCustomerUserId } from "@/lib/account/customerAuth";
import { findUserById } from "@/lib/account/users";
import { newReference, readBillingConfig, toMinorUnits } from "@/lib/account/billingModel";
import { publicOrigin } from "@/lib/account/publicOrigin";
import { clientIp, limiters, tooManyRequests } from "@/lib/account/rateLimit";

export const runtime = "nodejs";

/**
 * Starts a Paystack payment. We ask Paystack for a hosted checkout page and send the customer there, so card
 * details never touch this app. The customer id travels in the payment's metadata and comes back in the
 * signed webhook, which is what actually grants the paid days.
 */
export async function POST(request: Request) {
  const config = readBillingConfig();
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!config.enabled || !secret) return Response.json({ error: "billing_off", message: "Payments are not switched on yet." }, { status: 503 });

  const userId = await getCustomerUserId(request);
  const user = userId ? await findUserById(userId) : undefined;
  if (!user) return Response.json({ error: "unauthorized", message: "Sign in first." }, { status: 401 });

  const limit = limiters.reset.hit(`checkout|${clientIp(request.headers)}|${user.id}`);
  if (!limit.allowed) return tooManyRequests(limit.retryAfterSeconds);

  let res: Response;
  try {
    res = await fetch("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: user.email,
        amount: toMinorUnits(config.price),
        currency: config.currency,
        reference: newReference(user.id, Date.now(), randomBytes(6).toString("hex")),
        callback_url: `${publicOrigin(request.url)}/account?paid=1`,
        metadata: { userId: user.id },
      }),
    });
  } catch {
    return Response.json({ error: "network", message: "Could not reach the payment service. Try again." }, { status: 502 });
  }
  const json = (await res.json().catch(() => null)) as { status?: boolean; message?: string; data?: { authorization_url?: string } } | null;
  if (!res.ok || !json?.status || !json.data?.authorization_url) {
    console.error(`[billing] Paystack initialize failed: HTTP ${res.status} ${json?.message ?? ""}`);
    return Response.json({ error: "provider", message: "The payment service refused the request. Check the price and currency settings." }, { status: 502 });
  }
  return Response.json({ url: json.data.authorization_url });
}
