import { listUsers } from "@/lib/account/users";
import { loadAllSetups } from "@/lib/account/customerSetup";
import { EMPTY_SETUP } from "@/lib/account/customerSetupModel";
import { loadAllConsents } from "@/lib/account/consent";
import { loadAllBilling } from "@/lib/account/billing";
import { loadAllPilotMembers } from "@/lib/members/pilotStore";
import { EMPTY_BILLING, billingStatus, readBillingConfig } from "@/lib/account/billingModel";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The operator's customer list. Behind the same dashboard gate as every other /api route (proxy.ts), so a
 * customer's own session can never reach it. Maps each user to a small safe shape: no password hash, no
 * Google id, no tokens.
 */
export async function GET() {
  const [users, setups, consents, billing, pilots, lives] = await Promise.all([listUsers(), loadAllSetups(), loadAllConsents(), loadAllBilling(), loadAllPilotMembers(), loadAllPilotMembers("live")]);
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
      // Never includes the token. The owner sees status, server and the last few log lines.
      pilot: pilots.get(u.id)
        ? {
            status: pilots.get(u.id)!.status,
            pausedBy: pilots.get(u.id)!.pausedBy ?? null,
            server: pilots.get(u.id)!.server,
            accountId: `…${pilots.get(u.id)!.accountId.slice(-6)}`,
            riskPct: pilots.get(u.id)!.riskPct,
            tradesToday: pilots.get(u.id)!.day.trades,
            lastLog: pilots.get(u.id)!.log.slice(-3).reverse(),
          }
        : null,
      // Live copy (a real account): same safe shape, plus whether the member accepted the risk statement.
      live: lives.get(u.id)
        ? {
            status: lives.get(u.id)!.status,
            pausedBy: lives.get(u.id)!.pausedBy ?? null,
            server: lives.get(u.id)!.server,
            accountId: `…${lives.get(u.id)!.accountId.slice(-6)}`,
            riskPct: lives.get(u.id)!.riskPct,
            tradesToday: lives.get(u.id)!.day.trades,
            acknowledged: Boolean(lives.get(u.id)!.ackAt),
            lastLog: lives.get(u.id)!.log.slice(-3).reverse(),
          }
        : null,
      billing: {
        enabled: config.enabled,
        status: billingStatus(billing.get(u.id) ?? EMPTY_BILLING, now, config.graceDays),
        paidUntil: billing.get(u.id)?.paidUntil ?? 0,
      },
    })),
  });
}
