import { eq } from "drizzle-orm";
import { getOptionalDb } from "../db/optionalClient";
import { engineModeState } from "../db/tradingSchema";

/**
 * The operator's own hands-off lock (operator request 2026-11-02, after deciding to stop
 * manual trading and let the autopilot work): for a chosen number of days the server
 * refuses every operator-placed trade -- hand-entered ones and Buy taps on signal cards
 * alike, since both go through /api/signals/{id}/execute. The autopilot calls
 * attemptExecution directly, so it is never affected. Unlocking early takes a full
 * UNLOCK_WAIT_MS, so a frustrated moment can't undo the decision. Kept as an extra
 * engine_mode_state row, the same as beginnerTools.ts, so no migration is needed.
 */

export const HANDS_OFF_MIN_DAYS = 1;
export const HANDS_OFF_MAX_DAYS = 90;
export const UNLOCK_WAIT_MS = 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const ROW_ID = "hands_off_lock";
const HYDRATE_RETRY_DELAYS_MS = [1_000, 3_000, 10_000, 30_000, 60_000];

export interface HandsOffState {
  lockedUntil: number | null;
  unlockRequestedAt: number | null;
}

export interface HandsOffStatus {
  locked: boolean;
  lockedUntil: number | null;
  /** When an early unlock takes effect, or null when none has been asked for. */
  unlockAt: number | null;
}

/** Pure. The lock ends at lockedUntil, or UNLOCK_WAIT_MS after an early unlock request. */
export function handsOffStatus(state: HandsOffState, now: number): HandsOffStatus {
  const unlockAt = state.unlockRequestedAt === null ? null : state.unlockRequestedAt + UNLOCK_WAIT_MS;
  const locked = state.lockedUntil !== null && now < state.lockedUntil && (unlockAt === null || now < unlockAt);
  return locked ? { locked, lockedUntil: state.lockedUntil, unlockAt } : { locked: false, lockedUntil: null, unlockAt: null };
}

/** Pure. A new lock can only lengthen a running one, and clears any pending unlock. */
export function startedLock(state: HandsOffState, days: number, now: number): HandsOffState {
  const running = handsOffStatus(state, now).lockedUntil ?? 0;
  return { lockedUntil: Math.max(running, now + days * DAY_MS), unlockRequestedAt: null };
}

export function isHandsOffDays(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= HANDS_OFF_MIN_DAYS && (value as number) <= HANDS_OFF_MAX_DAYS;
}

/** An unreadable saved row reads as unlocked: the lock is the operator's own choice, not a safety gate. */
export function parseHandsOffState(saved: string): HandsOffState {
  try {
    const parsed = JSON.parse(saved) as Partial<Record<keyof HandsOffState, unknown>>;
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
    return { lockedUntil: num(parsed.lockedUntil), unlockRequestedAt: num(parsed.unlockRequestedAt) };
  } catch {
    return { lockedUntil: null, unlockRequestedAt: null };
  }
}

const globalKey = Symbol.for("forex-ai.handsOffLock");
type GlobalWithState = typeof globalThis & { [globalKey]?: HandsOffState };
const g = globalThis as GlobalWithState;
const state: HandsOffState = g[globalKey] ?? (g[globalKey] = { lockedUntil: null, unlockRequestedAt: null });

function save(): void {
  const db = getOptionalDb();
  if (!db) return;
  const row = { id: ROW_ID, mode: JSON.stringify(state), updatedAt: new Date() };
  void db
    .insert(engineModeState)
    .values(row)
    .onConflictDoUpdate({ target: engineModeState.id, set: row })
    .catch((error: unknown) => console.error("[handsOffLock] failed to save the lock:", error));
}

export function getHandsOffStatus(now = Date.now()): HandsOffStatus {
  return handsOffStatus(state, now);
}

export function startHandsOff(days: number, now = Date.now()): HandsOffStatus {
  Object.assign(state, startedLock(state, days, now));
  save();
  return handsOffStatus(state, now);
}

/** Starts the UNLOCK_WAIT_MS countdown; asking again doesn't restart it. */
export function requestHandsOffUnlock(now = Date.now()): HandsOffStatus {
  if (handsOffStatus(state, now).locked && state.unlockRequestedAt === null) {
    state.unlockRequestedAt = now;
    save();
  }
  return handsOffStatus(state, now);
}

export function cancelHandsOffUnlock(now = Date.now()): HandsOffStatus {
  if (state.unlockRequestedAt !== null) {
    state.unlockRequestedAt = null;
    save();
  }
  return handsOffStatus(state, now);
}

export async function hydrateHandsOffLock(): Promise<void> {
  const db = getOptionalDb();
  if (!db) return;
  for (let attempt = 0; attempt <= HYDRATE_RETRY_DELAYS_MS.length; attempt++) {
    try {
      const rows = await db.select().from(engineModeState).where(eq(engineModeState.id, ROW_ID)).limit(1);
      if (rows[0]) Object.assign(state, parseHandsOffState(rows[0].mode));
      return;
    } catch (error) {
      console.error(`[handsOffLock] hydrate attempt ${attempt + 1} failed:`, error);
      if (attempt < HYDRATE_RETRY_DELAYS_MS.length) await new Promise((r) => setTimeout(r, HYDRATE_RETRY_DELAYS_MS[attempt]));
    }
  }
}

/** The refusal the execute and manual-signal routes return while the lock is on. */
export function handsOffRefusal(status: HandsOffStatus): Response {
  return Response.json(
    {
      status: "blocked",
      error: "hands_off",
      code: "hands_off",
      reason: "Hands-off lock is on: autopilot is trading alone, and manual trades are paused.",
      message: "Hands-off lock is on: autopilot is trading alone, and manual trades are paused.",
      lockedUntil: status.lockedUntil,
      unlockAt: status.unlockAt,
    },
    { status: 423 }
  );
}
