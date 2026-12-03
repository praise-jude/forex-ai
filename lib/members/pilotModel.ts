import { z } from "zod";

/**
 * Rules for the member DEMO pilot, kept free of database and network code so they can be tested.
 *
 * What the pilot is: when the owner's engine takes a London or Tokyo breakout, the same trade is also placed on
 * each APPROVED member's own DEMO account (their MetaApi account), sized from that account's own equity.
 * It is demo-only by design: an account whose server name does not say "demo" is refused and paused.
 */

export const REGIONS = ["london", "new-york", "singapore"] as const;
export type Region = (typeof REGIONS)[number];

export const MAX_RISK_PCT = 1; // a member can never set more than this per trade
export const DEFAULT_RISK_PCT = 0.5;
export const MAX_TRADES_PER_DAY = 3;
export const DAILY_LOSS_HALT_PCT = 2; // a member's copying stops for the day after this drop from the day's start equity
/** An order is never sent for a bar that closed longer ago than this (the owner's own engine has the same rule). */
export const MAX_SIGNAL_AGE_MS = 5 * 60_000;

export type PilotStatus = "pending" | "approved" | "paused" | "rejected";
export type PausedBy = "member" | "admin" | "safety";

export interface PilotLogEntry {
  at: number;
  signalId: string;
  pair: string;
  outcome: "placed" | "skipped" | "error";
  detail: string;
}

export interface PilotDay {
  key: string; // UTC date, YYYY-MM-DD
  startEquity: number;
  trades: number;
  halted: boolean;
}

export interface PilotMember {
  accountId: string;
  /** The MetaApi token, encrypted (credentials.ts). Never returned by any API. */
  tokenEnc: string;
  tokenLast4: string;
  region: Region;
  riskPct: number;
  status: PilotStatus;
  pausedBy?: PausedBy;
  /** Server name MetaApi reported when the account was connected, e.g. EBCFinancialGroupKY-Demo. */
  server: string;
  connectedAt: number;
  approvedAt: number;
  day: PilotDay;
  copiedSignalIds: string[];
  log: PilotLogEntry[];
}

/** The only rule that keeps real money out of the pilot: the broker server's own name must say demo. */
export function isDemoServer(server: string | undefined | null): boolean {
  return typeof server === "string" && /demo/i.test(server);
}

export const ConnectSchema = z.object({
  // A MetaApi account id is a UUID.
  accountId: z.string().trim().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "That does not look like a MetaApi account id."),
  // A MetaApi token is a long JWT; we only check it is plausibly one, MetaApi itself is the real test.
  token: z.string().trim().min(40, "That token looks too short.").max(4000).regex(/^[A-Za-z0-9._-]+$/, "That token has characters a MetaApi token never has."),
  region: z.enum(REGIONS).default("london"),
  riskPct: z.number().min(0.1).max(MAX_RISK_PCT).default(DEFAULT_RISK_PCT),
});
export type ConnectInput = z.infer<typeof ConnectSchema>;

export const utcDayKey = (now: number): string => new Date(now).toISOString().slice(0, 10);

/** A new UTC day starts the member's counters and start-of-day equity again. */
export function rollDay(day: PilotDay | undefined, now: number, equity: number): PilotDay {
  const key = utcDayKey(now);
  if (day && day.key === key) return day;
  return { key, startEquity: equity, trades: 0, halted: false };
}

export type CopyDecision = { ok: true } | { ok: false; reason: string };

/** Everything that can stop a copy for one member, in the order it is checked. */
export function canCopy(member: PilotMember, day: PilotDay, equity: number, signalId: string, signalAgeMs: number | null): CopyDecision {
  if (member.status !== "approved") return { ok: false, reason: `member is ${member.status}` };
  if (member.copiedSignalIds.includes(signalId)) return { ok: false, reason: "this signal was already copied" };
  if (signalAgeMs !== null && signalAgeMs > MAX_SIGNAL_AGE_MS) return { ok: false, reason: "the signal is too old to enter" };
  if (day.halted) return { ok: false, reason: "stopped for today after the daily loss limit" };
  if (day.startEquity > 0 && equity <= day.startEquity * (1 - DAILY_LOSS_HALT_PCT / 100)) {
    return { ok: false, reason: `daily loss limit reached (equity down ${DAILY_LOSS_HALT_PCT}% or more)` };
  }
  if (day.trades >= MAX_TRADES_PER_DAY) return { ok: false, reason: `already ${MAX_TRADES_PER_DAY} trades today` };
  return { ok: true };
}

/** The member's chosen risk, never above the hard cap. */
export function effectiveRiskPct(member: Pick<PilotMember, "riskPct">): number {
  return Math.min(Math.max(member.riskPct, 0.1), MAX_RISK_PCT);
}

export function appendLog(log: PilotLogEntry[], entry: PilotLogEntry): PilotLogEntry[] {
  return [...log, entry].slice(-40);
}

export function rememberSignal(ids: string[], id: string): string[] {
  return [...ids, id].slice(-30);
}

/** Which of the owner's signals are copied to members: London and Tokyo breakouts, while the engine is not in
 * analysis mode, the pilot's global switch is on, and the autopilot is allowed to trade that source. */
export function shouldCopyToMembers(input: { enabled: boolean; mode: string; source: string; autopilotSources: string[] }): boolean {
  if (!input.enabled) return false;
  if (input.mode === "analysis") return false;
  if (input.source !== "london_breakout" && input.source !== "tokyo_breakout") return false;
  return input.autopilotSources.length === 0 || input.autopilotSources.includes(input.source);
}
