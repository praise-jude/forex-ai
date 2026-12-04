import { computeLotSize } from "../market/positionSizing";
import { brokerSymbol } from "../market/symbols";
import type { Signal, SymbolSpec } from "../market/types";
import { decryptSecret, readCredentialKey } from "./credentials";
import {
  MetaApiRestError,
  getAccountInformation,
  getSymbolSpec,
  placeMarketOrder,
  type MemberAccountInfo,
  type MemberCreds,
  type MemberOrder,
} from "./metaApiRest";
import { appendLog, canCopy, effectiveRiskPct, rememberSignal, rollDay, TRACK_RULES, type PilotMember, type Track } from "./pilotModel";
import { isPilotEnabled, loadAllPilotMembers, savePilotMember } from "./pilotStore";
import { customerAccess } from "../account/billing";
import { isCustomerDisabled } from "../account/customerSetup";

/**
 * Copies one of the owner's London/Tokyo breakout signals to every approved member's DEMO account.
 *
 * Safety, in order: the master switch and credential key must be on; each member must be approved; the member's
 * server name must say "demo" (otherwise they are paused on the spot and nothing is sent); then the daily loss
 * limit, the daily trade cap, the signal's age and a once-only check apply. Every failure is caught and written to
 * that member's own log, so one member's problem never reaches another member or the owner's own engine.
 */

export interface CopierDeps {
  isEnabled: () => Promise<boolean>;
  loadMembers: () => Promise<Map<string, PilotMember>>;
  saveMember: (userId: string, member: PilotMember) => Promise<void>;
  key: () => Buffer | null;
  accountInfo: (creds: MemberCreds) => Promise<MemberAccountInfo>;
  symbolSpec: (creds: MemberCreds, symbol: string) => Promise<SymbolSpec>;
  placeOrder: (creds: MemberCreds, order: MemberOrder) => Promise<{ orderId?: string; positionId?: string }>;
  now: () => number;
  /** Extra per-member gate (live copy: not deactivated, subscription in good standing). Absent means allowed. */
  memberAllowed?: (userId: string) => Promise<{ ok: true } | { ok: false; reason: string }>;
}

/** Live copy only: a deactivated customer, or one whose paid time has run out, is never copied. */
async function liveMemberAllowed(userId: string): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (await isCustomerDisabled(userId)) return { ok: false, reason: "the customer is deactivated" };
  if ((await customerAccess(userId)).blocked) return { ok: false, reason: "the subscription has run out" };
  return { ok: true };
}

const defaultDepsFor = (track: Track): CopierDeps => ({
  isEnabled: () => isPilotEnabled(track),
  loadMembers: () => loadAllPilotMembers(track),
  saveMember: (userId, member) => savePilotMember(userId, member, Date.now(), track),
  key: () => readCredentialKey(),
  accountInfo: (c) => getAccountInformation(c),
  symbolSpec: (c, s) => getSymbolSpec(c, s),
  placeOrder: (c, o) => placeMarketOrder(c, o),
  now: Date.now,
  memberAllowed: track === "live" ? liveMemberAllowed : undefined,
});

/** Copies to members' DEMO accounts. */
export function copySignalToMembers(signal: Signal, deps: CopierDeps = defaultDepsFor("demo")): Promise<{ attempted: number; placed: number }> {
  return copyToTrack(signal, deps, "demo");
}

/** Copies to members' LIVE accounts (real money). Called only while the owner is trading live, and only for
 * members the owner approved for live; every limit in TRACK_RULES.live applies. */
export function copySignalToLiveMembers(signal: Signal, deps: CopierDeps = defaultDepsFor("live")): Promise<{ attempted: number; placed: number }> {
  return copyToTrack(signal, deps, "live");
}

async function copyToTrack(signal: Signal, deps: CopierDeps, track: Track): Promise<{ attempted: number; placed: number }> {
  const key = deps.key();
  if (!key || !(await deps.isEnabled())) return { attempted: 0, placed: 0 };

  const members = [...(await deps.loadMembers())].filter(([, m]) => m.status === "approved");
  let placed = 0;
  // One member at a time: a pilot is a handful of accounts, and this keeps each one's failure separate and simple.
  for (const [userId, member] of members) {
    try {
      if (await copyToMember(userId, member, signal, key, deps, track)) placed++;
    } catch (error) {
      console.error(`[member-pilot] unexpected error for ${userId.slice(0, 8)} on ${signal.pair} (ignored):`, error instanceof Error ? error.message : error);
    }
  }
  return { attempted: members.length, placed };
}

async function copyToMember(userId: string, member: PilotMember, signal: Signal, key: Buffer, deps: CopierDeps, track: Track): Promise<boolean> {
  const now = deps.now();
  const rules = TRACK_RULES[track];
  const token = decryptSecret(member.tokenEnc, key);
  const log = (outcome: "placed" | "skipped" | "error", detail: string, base: PilotMember = member): PilotMember => ({
    ...base,
    log: appendLog(base.log, { at: now, signalId: signal.id, pair: signal.pair, outcome, detail }),
  });
  if (!token) {
    await deps.saveMember(userId, { ...log("error", "the stored token could not be read; reconnect the account"), status: "paused", pausedBy: "safety" });
    return false;
  }
  const creds: MemberCreds = { accountId: member.accountId, token, region: member.region };

  let info: MemberAccountInfo;
  try {
    info = await deps.accountInfo(creds);
  } catch (error) {
    await deps.saveMember(userId, log("error", error instanceof Error ? error.message : "could not read the account"));
    return false;
  }

  // The hard server rule, checked on EVERY copy, not just when the account was connected: demo track needs a demo
  // server, live track a real one. A mismatch pauses the member on the spot and nothing is sent.
  if (!rules.serverOk(info.server)) {
    await deps.saveMember(userId, { ...log("error", `refused: server "${info.server}" ${rules.serverRefusal}`), status: "paused", pausedBy: "safety" });
    return false;
  }
  if (track === "live" && !member.ackAt) {
    await deps.saveMember(userId, { ...log("error", "refused: the real-money risk statement was never accepted"), status: "paused", pausedBy: "safety" });
    return false;
  }
  if (deps.memberAllowed) {
    const allowed = await deps.memberAllowed(userId);
    if (!allowed.ok) {
      await deps.saveMember(userId, log("skipped", allowed.reason));
      return false;
    }
  }
  if (!info.tradeAllowed) {
    await deps.saveMember(userId, log("skipped", "trading is not allowed on this account"));
    return false;
  }

  const day = rollDay(member.day, now, info.equity);
  const age = signal.barClosedAt ? now - signal.barClosedAt : null;
  const decision = canCopy(member, day, info.equity, signal.id, age, rules);
  if (!decision.ok) {
    await deps.saveMember(userId, { ...log("skipped", decision.reason), day: { ...day, halted: day.halted || decision.reason.startsWith("daily loss") } });
    return false;
  }

  try {
    const symbol = brokerSymbol(signal.pair);
    const spec = await deps.symbolSpec(creds, symbol);
    const sizing = computeLotSize(signal, info.equity, effectiveRiskPct(member, rules), spec);
    if ("skipped" in sizing) {
      await deps.saveMember(userId, { ...log("skipped", sizing.reason), day });
      return false;
    }
    await deps.placeOrder(creds, {
      symbol,
      direction: signal.direction,
      volume: sizing.lots,
      stopLoss: signal.stopLoss,
      takeProfit: signal.takeProfit,
      comment: `FXAI ${signal.pair}`,
    });
    const updated = log("placed", `${signal.direction} ${sizing.lots} lots`);
    await deps.saveMember(userId, {
      ...updated,
      day: { ...day, trades: day.trades + 1 },
      copiedSignalIds: rememberSignal(member.copiedSignalIds, signal.id),
    });
    return true;
  } catch (error) {
    const detail = error instanceof MetaApiRestError || error instanceof Error ? error.message : "order failed";
    // A refused or failed order is remembered too, so the same signal is not retried against the same member.
    await deps.saveMember(userId, { ...log("error", detail), day, copiedSignalIds: rememberSignal(member.copiedSignalIds, signal.id) });
    return false;
  }
}
