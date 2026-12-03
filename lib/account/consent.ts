import { eq, like } from "drizzle-orm";
import { getOptionalDb } from "../db/optionalClient";
import { engineModeState } from "../db/tradingSchema";

/**
 * Proof that a customer agreed to the terms, privacy policy and risk warning: which version, and when.
 * One small JSON row per customer in engine_mode_state (the same no-migration approach as customerSetup.ts).
 * Customers who signed up before the consent box existed simply have no record.
 */

export interface Consent {
  version: string;
  at: number;
}

const ROW_PREFIX = "customer_consent:";
export const consentRowId = (userId: string) => `${ROW_PREFIX}${userId}`;

export function parseConsent(raw: string | null | undefined): Consent | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<Consent>;
    return typeof v.version === "string" && typeof v.at === "number" ? { version: v.version, at: v.at } : null;
  } catch {
    return null;
  }
}

export async function recordConsent(userId: string, version: string, now: number = Date.now()): Promise<void> {
  const db = getOptionalDb();
  if (!db) return;
  const row = { id: consentRowId(userId), mode: JSON.stringify({ version, at: now } satisfies Consent), updatedAt: new Date(now) };
  await db.insert(engineModeState).values(row).onConflictDoUpdate({ target: engineModeState.id, set: row });
}

export async function loadAllConsents(): Promise<Map<string, Consent>> {
  const out = new Map<string, Consent>();
  const db = getOptionalDb();
  if (!db) return out;
  const rows = await db.select().from(engineModeState).where(like(engineModeState.id, `${ROW_PREFIX}%`));
  for (const row of rows) {
    const consent = parseConsent(row.mode);
    if (consent) out.set(row.id.slice(ROW_PREFIX.length), consent);
  }
  return out;
}

export async function deleteConsent(userId: string): Promise<void> {
  const db = getOptionalDb();
  if (!db) return;
  await db.delete(engineModeState).where(eq(engineModeState.id, consentRowId(userId)));
}
