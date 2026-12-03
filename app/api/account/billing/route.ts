import { getCustomerUserId } from "@/lib/account/customerAuth";
import { customerAccess } from "@/lib/account/billing";
import { readBillingConfig } from "@/lib/account/billingModel";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** What the customer's billing card shows: the price, whether they have paid access, and until when. */
export async function GET(request: Request) {
  const userId = await getCustomerUserId(request);
  if (!userId) return Response.json({ error: "unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  const config = readBillingConfig();
  const access = await customerAccess(userId, Date.now(), config);
  return Response.json(
    {
      enabled: config.enabled,
      price: config.price,
      currency: config.currency,
      accessDays: 30,
      minBalanceText: config.minBalanceText,
      status: access.status,
      paidUntil: access.paidUntil,
      blocked: access.blocked,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
