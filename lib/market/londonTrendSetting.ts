import { eq } from "drizzle-orm";
import { getOptionalDb } from "../db/optionalClient";
import { engineModeState } from "../db/tradingSchema";

/**
 * The London daily-trend filter switch (operator request 2026-12-14): whether a London breakout must
 * agree with the daily trend (londonTrend.ts). ON for live and demo unless the dashboard (or
 * LONDON_TREND_FILTER_ENABLED=false) turns it off. Takes effect on the next 15m bar, no restart.
 * Null = never set, so the env var / default applies. One engine_mode_state row, the same
 * no-migration approach as londonStopSetting.ts.
 */

const ROW_ID = "london_trend_filter";

const globalKey = Symbol.for("forex-ai.londonTrendSetting");
type State = { override: boolean | null; setThisBoot: boolean };
type GlobalWithState = typeof globalThis & { [globalKey]?: State };
const g = globalThis as GlobalWithState;
const state: State = g[globalKey] ?? (g[globalKey] = { override: null, setThisBoot: false });

/** The dashboard's choice, or null when it has never been set (use the env var). */
export function getLondonTrendOverride(): boolean | null {
  return state.override;
}

/** Whether the filter applies right now, to both accounts (one signal feeds both). */
export function isLondonTrendFilterOn(): boolean {
  return state.override ?? process.env.LONDON_TREND_FILTER_ENABLED?.trim().toLowerCase() !== "false";
}

export function setLondonTrendOverride(enabled: boolean): boolean {
  state.override = enabled;
  state.setThisBoot = true;
  const db = getOptionalDb();
  if (db) {
    const row = { id: ROW_ID, mode: enabled ? "on" : "off", updatedAt: new Date() };
    void db
      .insert(engineModeState)
      .values(row)
      .onConflictDoUpdate({ target: engineModeState.id, set: row })
      .catch((error: unknown) => console.error("[londonTrendSetting] failed to persist:", error));
  }
  return enabled;
}

// Same retry posture as riskSetting.ts's hydrate.
const HYDRATE_RETRY_DELAYS_MS = [1_000, 3_000, 10_000, 30_000, 60_000, 120_000];

/** Called once from bootstrap.ts: restores the last dashboard choice after a restart. */
export async function hydrateLondonTrendSetting(sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<void> {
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
      console.error(`[londonTrendSetting] hydrate attempt ${attempt + 1} failed:`, error);
      if (attempt < HYDRATE_RETRY_DELAYS_MS.length) await sleep(HYDRATE_RETRY_DELAYS_MS[attempt]);
    }
  }
}

/** Test-only. */
export function resetLondonTrendSettingForTests(): void {
  state.override = null;
  state.setThisBoot = false;
}
