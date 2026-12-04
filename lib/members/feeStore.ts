import { eq, like } from "drizzle-orm";
import { getOptionalDb } from "../db/optionalClient";
import { engineModeState } from "../db/tradingSchema";
import { EMPTY_LEDGER, parseLedger, type FeeLedger } from "./feeModel";

/** One JSON ledger per member ("member_fee:<id>") in engine_mode_state, the same no-migration store the other records use. */
const PREFIX = "member_fee:";

export async function loadLedger(userId: string): Promise<FeeLedger> {
  const db = getOptionalDb();
  if (!db) return { ...EMPTY_LEDGER, statements: [] };
  const rows = await db.select().from(engineModeState).where(eq(engineModeState.id, `${PREFIX}${userId}`)).limit(1);
  return parseLedger(rows[0]?.mode);
}

export async function saveLedger(userId: string, ledger: FeeLedger, now: number = Date.now()): Promise<void> {
  const db = getOptionalDb();
  if (!db) throw new Error("No database is configured.");
  const row = { id: `${PREFIX}${userId}`, mode: JSON.stringify(ledger), updatedAt: new Date(now) };
  await db.insert(engineModeState).values(row).onConflictDoUpdate({ target: engineModeState.id, set: row });
}

export async function deleteLedger(userId: string): Promise<void> {
  const db = getOptionalDb();
  if (!db) return;
  await db.delete(engineModeState).where(eq(engineModeState.id, `${PREFIX}${userId}`));
}

export async function loadAllLedgers(): Promise<Map<string, FeeLedger>> {
  const out = new Map<string, FeeLedger>();
  const db = getOptionalDb();
  if (!db) return out;
  const rows = await db.select().from(engineModeState).where(like(engineModeState.id, `${PREFIX}%`));
  for (const r of rows) out.set(r.id.slice(PREFIX.length), parseLedger(r.mode));
  return out;
}
