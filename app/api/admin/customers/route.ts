import { listUsers } from "@/lib/account/users";
import { loadAllSetups } from "@/lib/account/customerSetup";
import { EMPTY_SETUP } from "@/lib/account/customerSetupModel";
import { loadAllConsents } from "@/lib/account/consent";
import { loadAllBilling } from "@/lib/account/billing";
import { EMPTY_BILLING, billingStatus, readBillingConfig } from "@/lib/account/billingModel";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The operator's customer list. Behind the same dashboard gate as every other /api route (proxy.ts), so a
 * customer's own session can never reach it. Maps each user to a small safe shape: no password hash, no
 * Google id, no tokens.
 */
export async function GET() {
  const [users, setups, consents, billing] = await Promise.all([listUsers(), loadAllSetups(), loadAllConsents(), loadAllBilling()]);
  const config = readBillingConfig();
  const now = Date.now();
  return Response.json({
    customers: users.map((u) => ({
      id: u.id,
      email: u.email,
      name: u.name ?? null,
      emailVerified: Boolean(u.emailVerifiedAt),
      googleLinked: Boolean(u.googleSub),
      createdAt: u.createdAt.getTime(),
      setup: setups.get(u.id) ?? EMPTY_SETUP,
      consent: consents.get(u.id) ?? null,
      billing: {
        enabled: config.enabled,
        status: billingStatus(billing.get(u.id) ?? EMPTY_BILLING, now, config.graceDays),
        paidUntil: billing.get(u.id)?.paidUntil ?? 0,
      },
    })),
  });
}
