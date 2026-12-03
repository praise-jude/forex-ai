import { like } from "drizzle-orm";
import { z } from "zod";
import { getOptionalDb } from "../db/optionalClient";
import { engineModeState } from "../db/tradingSchema";

/**
 * The operator's own progress notes for helping each customer get set up (broker account, MetaApi
 * account). Stored as one small JSON row per customer in engine_mode_state, the same no-migration
 * approach riskSetting.ts and beginner_tools already use.
 *
 * This is a tracking list, NOT a vault: it must never hold a customer's broker password, trading
 * password or MetaApi token. The admin page says so, and looksLikeSecret() below refuses the obvious
 * cases so a slip does not end up in the database.
 */

export const SETUP_STAGES = ["signed_up", "broker_account", "metaapi_account", "connected", "ready", "paused"] as const;
export type SetupStage = (typeof SETUP_STAGES)[number];

export const SETUP_STAGE_LABEL: Record<SetupStage, string> = {
  signed_up: "Signed up",
  broker_account: "Broker account opened",
  metaapi_account: "MetaApi account added",
  connected: "MetaApi shows Connected",
  ready: "Ready",
  paused: "Paused",
};

export interface CustomerSetup {
  stage: SetupStage;
  broker: string;
  contact: string;
  notes: string;
  updatedAt: number;
}

export const EMPTY_SETUP: CustomerSetup = { stage: "signed_up", broker: "", contact: "", notes: "", updatedAt: 0 };

const ROW_PREFIX = "customer_setup:";
export const setupRowId = (userId: string) => `${ROW_PREFIX}${userId}`;

/** A 64-hex session/API-style token, an Resend/OpenAI-style key, or a long unbroken token-like string. */
export function looksLikeSecret(text: string): boolean {
  if (/\b[0-9a-f]{64}\b/i.test(text)) return true;
  if (/\bre_[A-Za-z0-9_]{20,}\b/.test(text)) return true;
  if (/\bsk-[A-Za-z0-9_-]{20,}\b/.test(text)) return true;
  if (/\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\./.test(text)) return true; // a JWT, which is what a MetaApi token is
  return false;
}

export const SetupPatchSchema = z
  .object({
    stage: z.enum(SETUP_STAGES).optional(),
    broker: z.string().trim().max(60).optional(),
    contact: z.string().trim().max(120).optional(),
    notes: z.string().trim().max(2000).optional(),
  })
  .refine((v) => ![v.broker, v.contact, v.notes].some((t) => t !== undefined && looksLikeSecret(t)), {
    message: "That looks like a password or token. Never store those here.",
  });
export type SetupPatch = z.infer<typeof SetupPatchSchema>;

/** Tolerant read: a missing, old or hand-edited row never throws, it just falls back to defaults. */
export function parseSetup(raw: string | null | undefined): CustomerSetup {
  if (!raw) return { ...EMPTY_SETUP };
  try {
    const v = JSON.parse(raw) as Partial<CustomerSetup>;
    return {
      stage: SETUP_STAGES.includes(v.stage as SetupStage) ? (v.stage as SetupStage) : "signed_up",
      broker: typeof v.broker === "string" ? v.broker : "",
      contact: typeof v.contact === "string" ? v.contact : "",
      notes: typeof v.notes === "string" ? v.notes : "",
      updatedAt: typeof v.updatedAt === "number" ? v.updatedAt : 0,
    };
  } catch {
    return { ...EMPTY_SETUP };
  }
}

export function applyPatch(current: CustomerSetup, patch: SetupPatch, now: number): CustomerSetup {
  return {
    stage: patch.stage ?? current.stage,
    broker: patch.broker ?? current.broker,
    contact: patch.contact ?? current.contact,
    notes: patch.notes ?? current.notes,
    updatedAt: now,
  };
}

/** Every saved setup record, keyed by user id. Empty (not an error) when there is no database. */
export async function loadAllSetups(): Promise<Map<string, CustomerSetup>> {
  const out = new Map<string, CustomerSetup>();
  const db = getOptionalDb();
  if (!db) return out;
  const rows = await db.select().from(engineModeState).where(like(engineModeState.id, `${ROW_PREFIX}%`));
  for (const row of rows) out.set(row.id.slice(ROW_PREFIX.length), parseSetup(row.mode));
  return out;
}

export async function saveSetup(userId: string, patch: SetupPatch, now: number = Date.now()): Promise<CustomerSetup> {
  const db = getOptionalDb();
  if (!db) throw new Error("No database is configured.");
  const current = (await loadAllSetups()).get(userId) ?? { ...EMPTY_SETUP };
  const next = applyPatch(current, patch, now);
  const row = { id: setupRowId(userId), mode: JSON.stringify(next), updatedAt: new Date(now) };
  await db.insert(engineModeState).values(row).onConflictDoUpdate({ target: engineModeState.id, set: row });
  return next;
}
