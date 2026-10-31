import { eq } from "drizzle-orm";
import { getOptionalDb } from "../db/optionalClient";
import { engineModeState } from "../db/tradingSchema";

/**
 * Risk per trade (% of balance) set from the dashboard instead of Railway's
 * RISK_PER_TRADE_PCT (operator request 2026-10-31: "how do I lower it from my end without
 * coming to you"). An explicit dashboard choice overrides the env var for the LIVE account
 * and takes effect on the very next trade -- no redeploy/restart. Null = never set, so the
 * env var applies exactly as before.
 *
 * Persisted as one extra row in engine_mode_state (id RISK_ROW_ID, value in `mode` as text)
 * rather than a new table: the production DB's migrations are applied by hand, and that
 * table is otherwise only ever read by its own singleton id, so the extra row can't be
 * mistaken for an engine mode.
 */

export const RISK_PCT_MIN = 0.25;
export const RISK_PCT_MAX = 3;
export const RISK_PCT_STEP = 0.25;
const RISK_ROW_ID = "risk_per_trade_pct";

const globalKey = Symbol.for("forex-ai.riskSetting");
type State = { override: number | null; setThisBoot: boolean };
type GlobalWithState = typeof globalThis & { [globalKey]?: State };
const g = globalThis as GlobalWithState;
const state: State = g[globalKey] ?? (g[globalKey] = { override: null, setThisBoot: false });

/** Snaps to the 0.25 grid inside [MIN, MAX]; NaN/Infinity is rejected (null). */
export function normalizeRiskPct(value: number): number | null {
  if (!Number.isFinite(value)) return null;
  const snapped = Math.round(value / RISK_PCT_STEP) * RISK_PCT_STEP;
  return Math.min(RISK_PCT_MAX, Math.max(RISK_PCT_MIN, Number(snapped.toFixed(2))));
}

/** The dashboard's choice, or null when it has never been set (use the env var). */
export function getRiskPctOverride(): number | null {
  return state.override;
}

export function setRiskPctOverride(value: number): number | null {
  const normalized = normalizeRiskPct(value);
  if (normalized === null) return null;
  state.override = normalized;
  state.setThisBoot = true;
  const db = getOptionalDb();
  if (db) {
    const row = { id: RISK_ROW_ID, mode: String(normalized), updatedAt: new Date() };
    void db
      .insert(engineModeState)
      .values(row)
      .onConflictDoUpdate({ target: engineModeState.id, set: row })
      .catch((error: unknown) => console.error("[riskSetting] failed to persist risk %:", error));
  }
  return normalized;
}

// Same retry posture as engineToggles.ts's hydrate (2026-10-28: a single read during a
// Postgres restart silently fell back to env defaults).
const HYDRATE_RETRY_DELAYS_MS = [1_000, 3_000, 10_000, 30_000, 60_000, 120_000];

/** Called once from bootstrap.ts: restores the last dashboard choice after a restart. */
export async function hydrateRiskSetting(sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<void> {
  const db = getOptionalDb();
  if (!db) return;
  for (let attempt = 0; attempt <= HYDRATE_RETRY_DELAYS_MS.length; attempt++) {
    try {
      const rows = await db.select().from(engineModeState).where(eq(engineModeState.id, RISK_ROW_ID)).limit(1);
      const stored = rows[0] ? normalizeRiskPct(Number(rows[0].mode)) : null;
      // A choice made since boot (while this was still retrying) always wins.
      if (stored !== null && !state.setThisBoot) state.override = stored;
      return;
    } catch (error) {
      console.error(`[riskSetting] hydrate attempt ${attempt + 1} failed:`, error);
      if (attempt < HYDRATE_RETRY_DELAYS_MS.length) await sleep(HYDRATE_RETRY_DELAYS_MS[attempt]);
    }
  }
}

/** Test-only. */
export function resetRiskSettingForTests(): void {
  state.override = null;
  state.setThisBoot = false;
}
