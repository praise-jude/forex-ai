import { getCustomerUserId } from "@/lib/account/customerAuth";
import { clientIp, limiters, tooManyRequests } from "@/lib/account/rateLimit";
import { encryptSecret, readCredentialKey } from "@/lib/members/credentials";
import { MetaApiRestError, getAccountInformation } from "@/lib/members/metaApiRest";
import { ConnectSchema, isDemoServer, utcDayKey, type PilotMember } from "@/lib/members/pilotModel";
import { deletePilotMember, isPilotEnabled, loadPilotMember, savePilotMember } from "@/lib/members/pilotStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

/** What the member sees about their own demo connection. Never includes the token, only its last 4 characters. */
export async function GET(request: Request) {
  const userId = await getCustomerUserId(request);
  if (!userId) return Response.json({ error: "unauthorized" }, { status: 401, headers: noStore });
  const available = Boolean(readCredentialKey()) && (await isPilotEnabled());
  const m = await loadPilotMember(userId);
  return Response.json(
    {
      available,
      connected: Boolean(m),
      status: m?.status ?? null,
      pausedBy: m?.pausedBy ?? null,
      accountId: m ? `…${m.accountId.slice(-6)}` : null,
      tokenLast4: m?.tokenLast4 ?? null,
      server: m?.server ?? null,
      riskPct: m?.riskPct ?? null,
      tradesToday: m && m.day.key === utcDayKey(Date.now()) ? m.day.trades : 0,
      log: (m?.log ?? []).slice(-10).reverse(),
    },
    { headers: noStore }
  );
}

/**
 * Connects a member's DEMO account. The token is checked against MetaApi right now, the broker's server name must
 * say "demo" (a live account is refused), and the token is stored encrypted. The member then waits for the owner's
 * approval: nothing is copied to a pending account.
 */
export async function POST(request: Request) {
  const userId = await getCustomerUserId(request);
  if (!userId) return Response.json({ error: "unauthorized", message: "Sign in first." }, { status: 401 });

  const key = readCredentialKey();
  if (!key) return Response.json({ error: "unavailable", message: "The demo pilot is not switched on yet." }, { status: 503 });

  const limit = limiters.signin.hit(`pilot-connect|${clientIp(request.headers)}|${userId}`);
  if (!limit.allowed) return tooManyRequests(limit.retryAfterSeconds);

  const parsed = ConnectSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "invalid_input", message: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  const { accountId, token, region, riskPct } = parsed.data;

  let info;
  try {
    info = await getAccountInformation({ accountId, token, region });
  } catch (error) {
    const message = error instanceof MetaApiRestError ? error.message : "Could not check the account.";
    return Response.json({ error: "metaapi", message }, { status: 400 });
  }
  if (!isDemoServer(info.server)) {
    return Response.json(
      { error: "not_demo", message: "This looks like a live account. The pilot only accepts demo accounts. Connect a demo account instead." },
      { status: 400 }
    );
  }

  const now = Date.now();
  const existing = await loadPilotMember(userId);
  const member: PilotMember = {
    accountId,
    tokenEnc: encryptSecret(token, key),
    tokenLast4: token.slice(-4),
    region,
    riskPct,
    status: "pending", // always starts pending, even when reconnecting: the owner approves each connection
    server: info.server,
    connectedAt: now,
    approvedAt: 0,
    day: { key: utcDayKey(now), startEquity: info.equity, trades: 0, halted: false },
    copiedSignalIds: existing?.accountId === accountId ? existing.copiedSignalIds : [],
    log: [],
  };
  await savePilotMember(userId, member, now);
  return Response.json({ ok: true, status: "pending", server: info.server });
}

/** Disconnects: deletes the stored token and every record of the connection. */
export async function DELETE(request: Request) {
  const userId = await getCustomerUserId(request);
  if (!userId) return Response.json({ error: "unauthorized" }, { status: 401 });
  await deletePilotMember(userId);
  return Response.json({ ok: true });
}
