import { listUsers } from "@/lib/account/users";
import { loadAllSetups } from "@/lib/account/customerSetup";
import { EMPTY_SETUP } from "@/lib/account/customerSetupModel";
import { loadAllConsents } from "@/lib/account/consent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The operator's customer list. Behind the same dashboard gate as every other /api route (proxy.ts), so a
 * customer's own session can never reach it. Maps each user to a small safe shape: no password hash, no
 * Google id, no tokens.
 */
export async function GET() {
  const [users, setups, consents] = await Promise.all([listUsers(), loadAllSetups(), loadAllConsents()]);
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
    })),
  });
}
