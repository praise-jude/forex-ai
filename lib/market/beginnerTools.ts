import { eq } from "drizzle-orm";
import { getOptionalDb } from "../db/optionalClient";
import { engineModeState } from "../db/tradingSchema";
import { BEGINNER_TOOL_KEYS, type BeginnerTool, type BeginnerTools } from "./tradingHabits";

/**
 * The operator's on/off switches for the beginner tools (operator request 2026-11-01).
 * Held on the server so the website and phone always agree, and kept as an extra
 * engine_mode_state row, the same as the news pause switch, so no migration is needed.
 * These tools only ever inform, so no switch here can affect a trade.
 */

const ROW_ID = "beginner_tools";
const HYDRATE_RETRY_DELAYS_MS = [1_000, 3_000, 10_000, 30_000, 60_000];

const allOn = (): BeginnerTools => ({ marketSigns: true, tradeLight: true, tradeCheck: true, habits: true, stopWarnings: true, words: true });

const globalKey = Symbol.for("forex-ai.beginnerTools");
type GlobalWithState = typeof globalThis & { [globalKey]?: BeginnerTools };
const g = globalThis as GlobalWithState;
const state: BeginnerTools = g[globalKey] ?? (g[globalKey] = allOn());

export function getBeginnerTools(): BeginnerTools {
  return { ...state };
}

export function isBeginnerTool(value: unknown): value is BeginnerTool {
  return BEGINNER_TOOL_KEYS.includes(value as BeginnerTool);
}

/** A tool missing from a saved row, or an unreadable row, stays on. */
export function parseBeginnerTools(saved: string): BeginnerTools {
  const tools = allOn();
  try {
    const parsed = JSON.parse(saved) as Partial<Record<BeginnerTool, unknown>>;
    for (const key of BEGINNER_TOOL_KEYS) if (parsed[key] === false) tools[key] = false;
  } catch {
    // Keeps the defaults: these are helpers, so on is the safe reading of a bad row.
  }
  return tools;
}

export function setBeginnerTool(tool: BeginnerTool, enabled: boolean): void {
  state[tool] = enabled;
  const db = getOptionalDb();
  if (!db) return;
  const row = { id: ROW_ID, mode: JSON.stringify(state), updatedAt: new Date() };
  void db
    .insert(engineModeState)
    .values(row)
    .onConflictDoUpdate({ target: engineModeState.id, set: row })
    .catch((error: unknown) => console.error("[beginnerTools] failed to save a switch:", error));
}

export async function hydrateBeginnerTools(): Promise<void> {
  const db = getOptionalDb();
  if (!db) return;
  for (let attempt = 0; attempt <= HYDRATE_RETRY_DELAYS_MS.length; attempt++) {
    try {
      const rows = await db.select().from(engineModeState).where(eq(engineModeState.id, ROW_ID)).limit(1);
      if (rows[0]) Object.assign(state, parseBeginnerTools(rows[0].mode));
      return;
    } catch (error) {
      console.error(`[beginnerTools] hydrate attempt ${attempt + 1} failed:`, error);
      if (attempt < HYDRATE_RETRY_DELAYS_MS.length) await new Promise((r) => setTimeout(r, HYDRATE_RETRY_DELAYS_MS[attempt]));
    }
  }
}
