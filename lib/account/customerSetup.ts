import { like } from "drizzle-orm";
import { getOptionalDb } from "../db/optionalClient";
import { engineModeState } from "../db/tradingSchema";
import { EMPTY_SETUP, applyPatch, parseSetup, type CustomerSetup, type SetupPatch } from "./customerSetupModel";

/**
 * Database side of the operator's per-customer setup notes. One small JSON row per customer in
 * engine_mode_state, the same no-migration approach riskSetting.ts and beginner_tools already use. The shape
 * and rules live in customerSetupModel.ts (no database imports, so the admin page can use them).
 */

const ROW_PREFIX = "customer_setup:";
export const setupRowId = (userId: string) => `${ROW_PREFIX}${userId}`;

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
