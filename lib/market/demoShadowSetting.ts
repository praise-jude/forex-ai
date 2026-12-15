import { eq } from "drizzle-orm";
import { getOptionalDb } from "../db/optionalClient";
import { engineModeState } from "../db/tradingSchema";
import type { EngineMode } from "./engineMode";

/**
 * The Demo Shadow on/off switch (operator request 2026-11-20: "add a demo account but make it off and
 * on so that I can always check it"). While ON and the engine is in LIVE mode, every London / Tokyo
 * breakout the autopilot takes is ALSO placed on the MetaApi demo account, so the engine can be watched
 * working without risking money. It never changes what the live account does: the demo order is a
 * separate, fire-and-forget attempt against the "demo" account, and demo trades are kept out of every
 * live score (tradeJournal.live()). OFF unless the dashboard (or DEMO_SHADOW_ENABLED=true) turns it on.
 * One extra engine_mode_state row, the same no-migration approach as londonStopSetting.ts.
 */

const ROW_ID = "demo_shadow";

const globalKey = Symbol.for("forex-ai.demoShadowSetting");
type State = { override: boolean | null; setThisBoot: boolean };
type GlobalWithState = typeof globalThis & { [globalKey]?: State };
const g = globalThis as GlobalWithState;
const state: State = g[globalKey] ?? (g[globalKey] = { override: null, setThisBoot: false });

/** The dashboard's choice, or null when it has never been set (use the env var). */
export function getDemoShadowOverride(): boolean | null {
  return state.override;
}

/** Whether the shadow is on: the dashboard's choice, else DEMO_SHADOW_ENABLED, else off. */
export function isDemoShadowEnabled(): boolean {
  return state.override ?? process.env.DEMO_SHADOW_ENABLED === "true";
}

export function setDemoShadowOverride(enabled: boolean): boolean {
  state.override = enabled;
  state.setThisBoot = true;
  const db = getOptionalDb();
  if (db) {
    const row = { id: ROW_ID, mode: enabled ? "on" : "off", updatedAt: new Date() };
    void db
      .insert(engineModeState)
      .values(row)
      .onConflictDoUpdate({ target: engineModeState.id, set: row })
      .catch((error: unknown) => console.error("[demoShadowSetting] failed to persist:", error));
  }
  return enabled;
}

const HYDRATE_RETRY_DELAYS_MS = [1_000, 3_000, 10_000, 30_000, 60_000, 120_000];

/** Called once from bootstrap.ts: restores the last dashboard choice after a restart. */
export async function hydrateDemoShadowSetting(sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<void> {
  const db = getOptionalDb();
  if (!db) return;
  for (let attempt = 0; attempt <= HYDRATE_RETRY_DELAYS_MS.length; attempt++) {
    try {
      const rows = await db.select().from(engineModeState).where(eq(engineModeState.id, ROW_ID)).limit(1);
      const stored = rows[0]?.mode === "on" ? true : rows[0]?.mode === "off" ? false : null;
      if (stored !== null && !state.setThisBoot) state.override = stored;
      return;
    } catch (error) {
      console.error(`[demoShadowSetting] hydrate attempt ${attempt + 1} failed:`, error);
      if (attempt < HYDRATE_RETRY_DELAYS_MS.length) await sleep(HYDRATE_RETRY_DELAYS_MS[attempt]);
    }
  }
}

/** The signal sources the shadow mirrors: the breakouts the autopilot trades. */
const SHADOWED_SOURCES = new Set(["london_breakout", "tokyo_breakout", "breakout_4h", "smc", "mean_reversion", "trend_continuation"]);

export interface ShadowDecisionInput {
  enabled: boolean;
  demoConfigured: boolean;
  mode: EngineMode;
  locked: boolean;
  source: string;
  autopilotSources: string[];
}

/** Pure. Whether a signal the live autopilot is handling should ALSO be tried on the demo account.
 * Only in LIVE mode: in DEMO mode the main path already trades demo, and in ANALYSIS nothing trades. */
export function shouldShadowToDemo(input: ShadowDecisionInput): boolean {
  if (!input.enabled || !input.demoConfigured) return false;
  if (input.mode !== "live" || input.locked) return false;
  if (!SHADOWED_SOURCES.has(input.source)) return false;
  return input.autopilotSources.length === 0 || input.autopilotSources.includes(input.source);
}

/** Test-only. */
export function resetDemoShadowSettingForTests(): void {
  state.override = null;
  state.setThisBoot = false;
}
