import { eq } from "drizzle-orm";
import { getOptionalDb } from "../db/optionalClient";
import { engineModeState } from "../db/tradingSchema";

/**
 * The per-engine test switches (operator request 2026-12-15: "we are testing to know which machine to use in
 * live trading"). SMC, Range (mean_reversion) and Trend (trend_continuation) each get two independent switches,
 * both OFF until the dashboard (or an env var) turns them on:
 *   - demo: the engine runs and trades on the DEMO account only -- it can never place a live trade;
 *   - live: the engine joins the live autopilot list, so it trades live (and demo) and can be compared.
 * If AUTOPILOT_SOURCES on the server already names the engine (or is empty, meaning every engine) it is already
 * a live engine and the switches change nothing. One engine_mode_state row per switch, no migration.
 */

export const SWITCHABLE_ENGINES = ["smc", "mean_reversion", "trend_continuation"] as const;
export type SwitchableEngine = (typeof SWITCHABLE_ENGINES)[number];
export type SwitchScope = "demo" | "live";

export function isSwitchableEngine(value: unknown): value is SwitchableEngine {
  return typeof value === "string" && (SWITCHABLE_ENGINES as readonly string[]).includes(value);
}

const ENV_NAME: Record<SwitchableEngine, string> = { smc: "SMC", mean_reversion: "RANGE", trend_continuation: "TREND" };

const rowId = (engine: SwitchableEngine, scope: SwitchScope) => `${engine}_${scope}_switch`;
const key = (engine: SwitchableEngine, scope: SwitchScope) => `${engine}:${scope}`;

const globalKey = Symbol.for("forex-ai.engineSwitchSetting");
type State = { overrides: Map<string, boolean>; setThisBoot: Set<string> };
type GlobalWithState = typeof globalThis & { [globalKey]?: State };
const g = globalThis as GlobalWithState;
const state: State = g[globalKey] ?? (g[globalKey] = { overrides: new Map(), setThisBoot: new Set() });

/** The dashboard's choice, or null when it has never been set (use the env var). */
export function getEngineSwitchOverride(engine: SwitchableEngine, scope: SwitchScope): boolean | null {
  return state.overrides.get(key(engine, scope)) ?? null;
}

/** True when the switch is on (the dashboard choice, else SMC_DEMO_ENABLED / RANGE_LIVE_ENABLED etc.). Off unless turned on. */
export function isEngineSwitchOn(engine: SwitchableEngine, scope: SwitchScope): boolean {
  return getEngineSwitchOverride(engine, scope) ?? process.env[`${ENV_NAME[engine]}_${scope.toUpperCase()}_ENABLED`] === "true";
}

export function setEngineSwitch(engine: SwitchableEngine, scope: SwitchScope, enabled: boolean): boolean {
  state.overrides.set(key(engine, scope), enabled);
  state.setThisBoot.add(key(engine, scope));
  const db = getOptionalDb();
  if (db) {
    const row = { id: rowId(engine, scope), mode: enabled ? "on" : "off", updatedAt: new Date() };
    void db
      .insert(engineModeState)
      .values(row)
      .onConflictDoUpdate({ target: engineModeState.id, set: row })
      .catch((error: unknown) => console.error("[engineSwitchSetting] failed to persist:", error));
  }
  return enabled;
}

// Same retry posture as riskSetting.ts's hydrate.
const HYDRATE_RETRY_DELAYS_MS = [1_000, 3_000, 10_000, 30_000, 60_000, 120_000];

/** Called once from bootstrap.ts: restores the last dashboard choices after a restart. */
export async function hydrateEngineSwitchSettings(sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<void> {
  const db = getOptionalDb();
  if (!db) return;
  for (let attempt = 0; attempt <= HYDRATE_RETRY_DELAYS_MS.length; attempt++) {
    try {
      for (const engine of SWITCHABLE_ENGINES) {
        for (const scope of ["demo", "live"] as const) {
          const rows = await db.select().from(engineModeState).where(eq(engineModeState.id, rowId(engine, scope))).limit(1);
          const stored = rows[0]?.mode === "on" ? true : rows[0]?.mode === "off" ? false : null;
          // A choice made since boot (while this was still retrying) always wins.
          if (stored !== null && !state.setThisBoot.has(key(engine, scope))) state.overrides.set(key(engine, scope), stored);
        }
      }
      return;
    } catch (error) {
      console.error(`[engineSwitchSetting] hydrate attempt ${attempt + 1} failed:`, error);
      if (attempt < HYDRATE_RETRY_DELAYS_MS.length) await sleep(HYDRATE_RETRY_DELAYS_MS[attempt]);
    }
  }
}

/** Test-only. */
export function resetEngineSwitchSettingsForTests(): void {
  state.overrides.clear();
  state.setThisBoot.clear();
}
