import { inArray } from "drizzle-orm";
import { getOptionalDb } from "../db/optionalClient";
import { engineModeState } from "../db/tradingSchema";
import { BEGINNER_TOOL_KEYS, MANUAL_PER_DAY_MAX, MANUAL_PER_DAY_MIN, MANUAL_TRADES_PER_DAY, type BeginnerTool, type BeginnerTools } from "./tradingHabits";

/**
 * The operator's on/off switches for the beginner tools (operator request 2026-11-01).
 * Held on the server so the website and phone always agree, and kept as an extra
 * engine_mode_state row, the same as the news pause switch, so no migration is needed.
 * These tools only ever inform, so no switch here can affect a trade. The daily manual trade
 * plan (operator request 2026-11-02) lives here too: it only moves when My habits warns.
 */

const ROW_ID = "beginner_tools";
const PER_DAY_ROW_ID = "manual_trades_per_day";
const HYDRATE_RETRY_DELAYS_MS = [1_000, 3_000, 10_000, 30_000, 60_000];

const allOn = (): BeginnerTools => ({ marketSigns: true, tradeLight: true, tradeCheck: true, habits: true, stopWarnings: true, words: true });

const globalKey = Symbol.for("forex-ai.beginnerTools");
const perDayKey = Symbol.for("forex-ai.beginnerTools.manualPerDay");
type GlobalWithState = typeof globalThis & { [globalKey]?: BeginnerTools; [perDayKey]?: { value: number } };
const g = globalThis as GlobalWithState;
const state: BeginnerTools = g[globalKey] ?? (g[globalKey] = allOn());
const perDay: { value: number } = g[perDayKey] ?? (g[perDayKey] = { value: MANUAL_TRADES_PER_DAY });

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

export function getManualTradesPerDay(): number {
  return perDay.value;
}

export function isManualTradesPerDay(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= MANUAL_PER_DAY_MIN && (value as number) <= MANUAL_PER_DAY_MAX;
}

/** An unreadable or out-of-range saved plan falls back to the default. */
export function parseManualTradesPerDay(saved: string): number {
  const value = Number(saved);
  return isManualTradesPerDay(value) ? value : MANUAL_TRADES_PER_DAY;
}

function save(id: string, mode: string, what: string): void {
  const db = getOptionalDb();
  if (!db) return;
  const row = { id, mode, updatedAt: new Date() };
  void db
    .insert(engineModeState)
    .values(row)
    .onConflictDoUpdate({ target: engineModeState.id, set: row })
    .catch((error: unknown) => console.error(`[beginnerTools] failed to save ${what}:`, error));
}

export function setBeginnerTool(tool: BeginnerTool, enabled: boolean): void {
  state[tool] = enabled;
  save(ROW_ID, JSON.stringify(state), "a switch");
}

export function setManualTradesPerDay(value: number): void {
  perDay.value = value;
  save(PER_DAY_ROW_ID, String(value), "the daily manual trade plan");
}

export async function hydrateBeginnerTools(): Promise<void> {
  const db = getOptionalDb();
  if (!db) return;
  for (let attempt = 0; attempt <= HYDRATE_RETRY_DELAYS_MS.length; attempt++) {
    try {
      const rows = await db.select().from(engineModeState).where(inArray(engineModeState.id, [ROW_ID, PER_DAY_ROW_ID]));
      for (const row of rows) {
        if (row.id === ROW_ID) Object.assign(state, parseBeginnerTools(row.mode));
        else perDay.value = parseManualTradesPerDay(row.mode);
      }
      return;
    } catch (error) {
      console.error(`[beginnerTools] hydrate attempt ${attempt + 1} failed:`, error);
      if (attempt < HYDRATE_RETRY_DELAYS_MS.length) await new Promise((r) => setTimeout(r, HYDRATE_RETRY_DELAYS_MS[attempt]));
    }
  }
}
