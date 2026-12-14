import { eq } from "drizzle-orm";
import { getOptionalDb } from "../db/optionalClient";
import { engineModeState } from "../db/tradingSchema";

/**
 * The "4h breakout" switch (operator request 2026-12-14): whether the autopilot trades the 4h breakout,
 * on live and demo. ON unless the dashboard (or BREAKOUT_4H_ENABLED=false) turns it off. It joins or
 * leaves an explicit AUTOPILOT_SOURCES list the same way Tokyo does (executionConfig.ts). One
 * engine_mode_state row, the same no-migration approach as londonStopSetting.ts.
 */

const ROW_ID = "breakout_4h_switch";

const globalKey = Symbol.for("forex-ai.breakout4hSetting");
type State = { override: boolean | null; setThisBoot: boolean };
type GlobalWithState = typeof globalThis & { [globalKey]?: State };
const g = globalThis as GlobalWithState;
const state: State = g[globalKey] ?? (g[globalKey] = { override: null, setThisBoot: false });

/** The dashboard's choice, or null when it has never been set (use the env var). */
export function getBreakout4hOverride(): boolean | null {
  return state.override;
}

export function setBreakout4hOverride(enabled: boolean): boolean {
  state.override = enabled;
  state.setThisBoot = true;
  const db = getOptionalDb();
  if (db) {
    const row = { id: ROW_ID, mode: enabled ? "on" : "off", updatedAt: new Date() };
    void db
      .insert(engineModeState)
      .values(row)
      .onConflictDoUpdate({ target: engineModeState.id, set: row })
      .catch((error: unknown) => console.error("[breakout4hSetting] failed to persist:", error));
  }
  return enabled;
}

// Same retry posture as riskSetting.ts's hydrate.
const HYDRATE_RETRY_DELAYS_MS = [1_000, 3_000, 10_000, 30_000, 60_000, 120_000];

/** Called once from bootstrap.ts: restores the last dashboard choice after a restart. */
export async function hydrateBreakout4hSetting(sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<void> {
  const db = getOptionalDb();
  if (!db) return;
  for (let attempt = 0; attempt <= HYDRATE_RETRY_DELAYS_MS.length; attempt++) {
    try {
      const rows = await db.select().from(engineModeState).where(eq(engineModeState.id, ROW_ID)).limit(1);
      const stored = rows[0]?.mode === "on" ? true : rows[0]?.mode === "off" ? false : null;
      // A choice made since boot (while this was still retrying) always wins.
      if (stored !== null && !state.setThisBoot) state.override = stored;
      return;
    } catch (error) {
      console.error(`[breakout4hSetting] hydrate attempt ${attempt + 1} failed:`, error);
      if (attempt < HYDRATE_RETRY_DELAYS_MS.length) await sleep(HYDRATE_RETRY_DELAYS_MS[attempt]);
    }
  }
}

/** Test-only. */
export function resetBreakout4hSettingForTests(): void {
  state.override = null;
  state.setThisBoot = false;
}
