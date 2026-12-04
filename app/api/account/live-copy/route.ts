import { getCustomerUserId } from "@/lib/account/customerAuth";
import { customerAccess } from "@/lib/account/billing";
import { loadSetup } from "@/lib/account/customerSetup";
import { clientIp, limiters, tooManyRequests } from "@/lib/account/rateLimit";
import { encryptSecret, readCredentialKey } from "@/lib/members/credentials";
import { MetaApiRestError, getAccountInformation } from "@/lib/members/metaApiRest";
import { connectSchemaFor, isLiveServer, TRACK_RULES, utcDayKey, type PilotMember } from "@/lib/members/pilotModel";
import { deletePilotMember, isPilotEnabled, loadPilotMember, savePilotMember } from "@/lib/members/pilotStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };
/** A member must have watched the pilot work on a demo account first: at least this many placed demo copies. */
export const DEMO_TRIAL_PLACED = 3;

async function demoTrialDone(userId: string): Promise<boolean> {
  if ((await loadSetup(userId)).tier === "vip") return true;
  const demo = await loadPilotMember(userId, "demo");
  return (demo?.log.filter((l) => l.outcome === "placed").length ?? 0) >= DEMO_TRIAL_PLACED;
}

/** What the member sees about their own LIVE copy connection. Never includes the token. */
export async function GET(request: Request) {
  const userId = await getCustomerUserId(request);
  if (!userId) return Response.json({ error: "unauthorized" }, { status: 401, headers: noStore });
  const available = Boolean(readCredentialKey()) && (await isPilotEnabled("live"));
  const m = await loadPilotMember(userId, "live");
  const rules = TRACK_RULES.live;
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
      limits: { maxRiskPct: rules.maxRiskPct, maxTradesPerDay: rules.maxTradesPerDay, dailyLossHaltPct: rules.dailyLossHaltPct },
      demoTrialDone: await demoTrialDone(userId),
      demoTrialNeeded: DEMO_TRIAL_PLACED,
      log: (m?.log ?? []).slice(-10).reverse(),
    },
    { headers: noStore }
  );
}

/**
 * Connects a member's LIVE account for copy trading. Checked right now: the switch is on, the member ticked the
 * real-money risk statement, finished the demo trial, their subscription is in good standing, and the token works on
 * a real (non-demo) server. The token is stored encrypted. The member then waits for the owner's approval; nothing is
 * copied to a pending account.
 */
export async function POST(request: Request) {
  const userId = await getCustomerUserId(request);
  if (!userId) return Response.json({ error: "unauthorized", message: "Sign in first." }, { status: 401 });

  const key = readCredentialKey();
  if (!key || !(await isPilotEnabled("live"))) return Response.json({ error: "unavailable", message: "Live copy is not switched on yet." }, { status: 503 });

  const limit = limiters.signin.hit(`live-connect|${clientIp(request.headers)}|${userId}`);
  if (!limit.allowed) return tooManyRequests(limit.retryAfterSeconds);

  const parsed = connectSchemaFor("live").safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "invalid_input", message: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  const { accountId, token, region, riskPct, acknowledgeRisk } = parsed.data;
  if (acknowledgeRisk !== true) {
    return Response.json({ error: "ack_required", message: "Tick the box to confirm you understand you can lose the money in this account." }, { status: 400 });
  }
  if (!(await demoTrialDone(userId))) {
    return Response.json({ error: "demo_first", message: `Try the demo pilot first: at least ${DEMO_TRIAL_PLACED} copied demo trades are needed before live copy.` }, { status: 409 });
  }
  if ((await customerAccess(userId)).blocked) {
    return Response.json({ error: "payment_required", message: "Your subscription has run out. Renew it, then connect." }, { status: 402 });
  }

  let info;
  try {
    info = await getAccountInformation({ accountId, token, region });
  } catch (error) {
    return Response.json({ error: "metaapi", message: error instanceof MetaApiRestError ? error.message : "Could not check the account." }, { status: 400 });
  }
  if (!isLiveServer(info.server)) {
    return Response.json({ error: "not_live", message: "That is a demo account. Connect your live account here, or use the demo pilot for practice." }, { status: 400 });
  }

  const now = Date.now();
  const existing = await loadPilotMember(userId, "live");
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
    ackAt: now,
  };
  await savePilotMember(userId, member, now, "live");
  return Response.json({ ok: true, status: "pending", server: info.server });
}

/** Disconnects: deletes the stored token and every record of the connection. */
export async function DELETE(request: Request) {
  const userId = await getCustomerUserId(request);
  if (!userId) return Response.json({ error: "unauthorized" }, { status: 401 });
  await deletePilotMember(userId, "live");
  return Response.json({ ok: true });
}
