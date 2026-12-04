import { eq, like } from "drizzle-orm";
import { getOptionalDb } from "../db/optionalClient";
import { engineModeState } from "../db/tradingSchema";
import type { PilotMember, Track } from "./pilotModel";

/**
 * Database side of the member pilot: one JSON row per member in engine_mode_state (the same no-migration approach
 * as the other small settings), plus one row for the pilot's global switch.
 */

// Two tracks, two sets of rows: the demo pilot, and live copy (members' real accounts) with its own master switch.
const MEMBER_PREFIX: Record<Track, string> = { demo: "member_pilot:", live: "member_live:" };
const SWITCH_ROW: Record<Track, string> = { demo: "member_pilot_enabled", live: "member_live_enabled" };

function parseMember(raw: string | null | undefined): PilotMember | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as PilotMember;
    return v && typeof v.accountId === "string" && typeof v.tokenEnc === "string" ? v : null;
  } catch {
    return null;
  }
}

export async function loadPilotMember(userId: string, track: Track = "demo"): Promise<PilotMember | null> {
  const db = getOptionalDb();
  if (!db) return null;
  const rows = await db.select().from(engineModeState).where(eq(engineModeState.id, `${MEMBER_PREFIX[track]}${userId}`)).limit(1);
  return parseMember(rows[0]?.mode);
}

export async function loadAllPilotMembers(track: Track = "demo"): Promise<Map<string, PilotMember>> {
  const out = new Map<string, PilotMember>();
  const db = getOptionalDb();
  if (!db) return out;
  const rows = await db.select().from(engineModeState).where(like(engineModeState.id, `${MEMBER_PREFIX[track]}%`));
  for (const row of rows) {
    const member = parseMember(row.mode);
    if (member) out.set(row.id.slice(MEMBER_PREFIX[track].length), member);
  }
  return out;
}

export async function savePilotMember(userId: string, member: PilotMember, now: number = Date.now(), track: Track = "demo"): Promise<void> {
  const db = getOptionalDb();
  if (!db) throw new Error("No database is configured.");
  const row = { id: `${MEMBER_PREFIX[track]}${userId}`, mode: JSON.stringify(member), updatedAt: new Date(now) };
  await db.insert(engineModeState).values(row).onConflictDoUpdate({ target: engineModeState.id, set: row });
}

export async function deletePilotMember(userId: string, track: Track = "demo"): Promise<void> {
  const db = getOptionalDb();
  if (!db) return;
  await db.delete(engineModeState).where(eq(engineModeState.id, `${MEMBER_PREFIX[track]}${userId}`));
}

/** The pilot's master switch. Off until the owner turns it on. */
export async function isPilotEnabled(track: Track = "demo"): Promise<boolean> {
  const db = getOptionalDb();
  if (!db) return false;
  const rows = await db.select().from(engineModeState).where(eq(engineModeState.id, SWITCH_ROW[track])).limit(1);
  return rows[0]?.mode === "on";
}

export async function setPilotEnabled(enabled: boolean, now: number = Date.now(), track: Track = "demo"): Promise<void> {
  const db = getOptionalDb();
  if (!db) throw new Error("No database is configured.");
  const row = { id: SWITCH_ROW[track], mode: enabled ? "on" : "off", updatedAt: new Date(now) };
  await db.insert(engineModeState).values(row).onConflictDoUpdate({ target: engineModeState.id, set: row });
}
