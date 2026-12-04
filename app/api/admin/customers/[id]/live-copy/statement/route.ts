import { z } from "zod";
import { findUserById } from "@/lib/account/users";
import { decryptSecret, readCredentialKey } from "@/lib/members/credentials";
import { carriedLossInto, computeFee, DEFAULT_FEE_RATE_PCT, monthRange, netCopiedProfit, type Statement } from "@/lib/members/feeModel";
import { loadLedger, saveLedger } from "@/lib/members/feeStore";
import { MetaApiRestError, getAccountInformation, getHistoryDeals } from "@/lib/members/metaApiRest";
import { loadPilotMember } from "@/lib/members/pilotStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DAY = 24 * 60 * 60 * 1000;
const Schema = z.object({ action: z.enum(["create", "mark_paid", "mark_unpaid"]), month: z.string() });

/** The member's saved statements (newest first). Owner only (operator login). */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ledger = await loadLedger(id);
  return Response.json({ statements: [...ledger.statements].sort((a, b) => b.month.localeCompare(a.month)) });
}

/**
 * The owner's monthly statement for one live-copy member: reads the member's own closed deals for a finished month,
 * keeps only the positions the copier opened, and works out the 20% fee with the loss carry-forward (feeModel.ts).
 * Nothing is charged. "create" saves the statement once per month; "mark_paid" records that the owner collected it.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await findUserById(id))) return Response.json({ error: "not_found", message: "No customer with that id." }, { status: 404 });
  const parsed = Schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "invalid_input", message: "Send {action, month: 'YYYY-MM'}." }, { status: 400 });
  const { action, month } = parsed.data;
  const range = monthRange(month);
  if (!range) return Response.json({ error: "invalid_month", message: "Month must look like 2026-12." }, { status: 400 });

  const ledger = await loadLedger(id);
  const existing = ledger.statements.find((s) => s.month === month);

  if (action === "mark_paid" || action === "mark_unpaid") {
    if (!existing) return Response.json({ error: "no_statement", message: "Create that month's statement first." }, { status: 404 });
    const paid = action === "mark_paid";
    const statements = ledger.statements.map((s) => (s.month === month ? { ...s, paid, paidAt: paid ? Date.now() : null } : s));
    await saveLedger(id, { statements });
    return Response.json({ statement: statements.find((s) => s.month === month) });
  }

  if (existing) return Response.json({ error: "exists", message: "That month already has a statement.", statement: existing }, { status: 409 });
  if (range.toMs > Date.now()) return Response.json({ error: "month_not_finished", message: "Wait until the month has ended." }, { status: 409 });
  // Carry-forward only works in order: a gap would silently lose an earlier month's loss.
  const earlier = ledger.statements.filter((s) => s.month < month).map((s) => s.month);
  if (earlier.length > 0) {
    const prev = new Date(range.fromMs - 1).toISOString().slice(0, 7);
    if (!earlier.includes(prev)) return Response.json({ error: "gap", message: `Create ${prev}'s statement first, so a loss carried forward is not missed.` }, { status: 409 });
  }

  const key = readCredentialKey();
  const member = await loadPilotMember(id, "live");
  if (!key || !member) return Response.json({ error: "not_connected", message: "This customer has no live copy connection." }, { status: 404 });
  const token = decryptSecret(member.tokenEnc, key);
  if (!token) return Response.json({ error: "token", message: "The stored token could not be read. Ask the member to reconnect." }, { status: 409 });
  const creds = { accountId: member.accountId, token, region: member.region };

  try {
    const info = await getAccountInformation(creds);
    // Entry deals can be from the 2 weeks before the month began (a trade opened late last month, closed this month).
    const all = await getHistoryDeals(creds, range.fromMs - 14 * DAY, range.toMs);
    const inMonth = all.filter((d) => {
      const t = d.time ? Date.parse(d.time) : NaN;
      return Number.isFinite(t) && t >= range.fromMs && t < range.toMs;
    });
    const { net, trades } = netCopiedProfit(inMonth, all);
    const fee = computeFee(net, carriedLossInto(ledger, month), DEFAULT_FEE_RATE_PCT);
    const statement: Statement = {
      month,
      trades,
      netProfit: fee.netProfit,
      carriedLossIn: fee.carriedLossIn,
      chargeable: fee.chargeable,
      fee: fee.fee,
      carriedLossOut: fee.carriedLossOut,
      ratePct: DEFAULT_FEE_RATE_PCT,
      currency: info.currency,
      createdAt: Date.now(),
      paid: false,
      paidAt: null,
    };
    await saveLedger(id, { statements: [...ledger.statements, statement] });
    return Response.json({ statement }, { status: 201 });
  } catch (error) {
    return Response.json({ error: "metaapi", message: error instanceof MetaApiRestError ? error.message : "Could not read the member's deals." }, { status: 502 });
  }
}
