import { z } from "zod";

/**
 * The shape of the operator's per-customer setup notes, and the pure rules around it. A separate file with
 * NO database imports on purpose: the admin page (a client component) imports from here, and pulling the
 * database driver into a browser bundle would break the build. The database read/write is in
 * customerSetup.ts.
 *
 * This is a tracking list, NOT a vault: it must never hold a customer's broker password, trading password
 * or MetaApi token. looksLikeSecret() refuses the obvious cases so a slip does not reach the database.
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

/** "vip" is the owner's grandfathered tier (no fees). A label for now: billing does not exist yet, so nothing
 * charges or switches anyone off, but the tier is recorded so it can be honoured when billing is built. */
export const SETUP_TIERS = ["standard", "vip"] as const;
export type SetupTier = (typeof SETUP_TIERS)[number];
export const SETUP_TIER_LABEL: Record<SetupTier, string> = {
  standard: "Standard",
  vip: "VIP (grandfathered, no fees)",
};

export interface CustomerSetup {
  stage: SetupStage;
  tier: SetupTier;
  /** Deactivated by the operator: the customer cannot sign in and any open session stops working. */
  disabled: boolean;
  broker: string;
  contact: string;
  notes: string;
  updatedAt: number;
}

export const EMPTY_SETUP: CustomerSetup = { stage: "signed_up", tier: "standard", disabled: false, broker: "", contact: "", notes: "", updatedAt: 0 };

/** A 64-hex session/API-style token, a Resend/OpenAI-style key, or a JWT (which is what a MetaApi token is). */
export function looksLikeSecret(text: string): boolean {
  if (/\b[0-9a-f]{64}\b/i.test(text)) return true;
  if (/\bre_[A-Za-z0-9_]{20,}\b/.test(text)) return true;
  if (/\bsk-[A-Za-z0-9_-]{20,}\b/.test(text)) return true;
  if (/\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\./.test(text)) return true;
  return false;
}

export const SetupPatchSchema = z
  .object({
    stage: z.enum(SETUP_STAGES).optional(),
    tier: z.enum(SETUP_TIERS).optional(),
    disabled: z.boolean().optional(),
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
      tier: SETUP_TIERS.includes(v.tier as SetupTier) ? (v.tier as SetupTier) : "standard",
      disabled: v.disabled === true,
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
    tier: patch.tier ?? current.tier,
    disabled: patch.disabled ?? current.disabled,
    broker: patch.broker ?? current.broker,
    contact: patch.contact ?? current.contact,
    notes: patch.notes ?? current.notes,
    updatedAt: now,
  };
}
