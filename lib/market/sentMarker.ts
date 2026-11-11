import fs from "node:fs";
import { eq } from "drizzle-orm";
import { getOptionalDb } from "../db/optionalClient";
import { engineModeState } from "../db/tradingSchema";

/**
 * "Already sent this day/week" markers for the scheduled messages (London check-in, weekly
 * digest). Kept as an engine_mode_state row, with the old on-disk JSON file as a fallback:
 * Railway's disk is wiped on every redeploy, so a file-only marker re-sent the day's message
 * after each restart (2026-11-11: the London check-in arrived again after an evening deploy).
 */

export async function readSentMarker(id: string, file: string): Promise<string | null> {
  const db = getOptionalDb();
  if (db) {
    try {
      const rows = await db.select().from(engineModeState).where(eq(engineModeState.id, id)).limit(1);
      if (rows[0]) return rows[0].mode;
    } catch (error) {
      console.error(`[sentMarker] reading ${id} failed, falling back to ${file}:`, error);
    }
  }
  try {
    return (JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ file, "utf-8")) as { value: string | null }).value;
  } catch {
    return null;
  }
}

export async function writeSentMarker(id: string, file: string, value: string): Promise<void> {
  try {
    fs.writeFileSync(file, JSON.stringify({ value }));
  } catch (error) {
    console.error(`[sentMarker] writing ${file} failed:`, error);
  }
  const db = getOptionalDb();
  if (!db) return;
  const row = { id, mode: value, updatedAt: new Date() };
  await db
    .insert(engineModeState)
    .values(row)
    .onConflictDoUpdate({ target: engineModeState.id, set: row })
    .catch((error: unknown) => console.error(`[sentMarker] persisting ${id} failed:`, error));
}
