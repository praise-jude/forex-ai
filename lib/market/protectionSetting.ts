import { eq } from "drizzle-orm";
import { getOptionalDb } from "../db/optionalClient";
import { engineModeState } from "../db/tradingSchema";
import type { AccountKey } from "./types";

/**
 * Dashboard safety switches (operator approval 2026-12-21, step 1 of the loss-prevention plan). Each one has a
 * demo and a live side, so it can be tested on demo first:
 *   - one_per_pair: no new autopilot trade on a pair while an autopilot trade on it is still open (stops the
 *     London + 4H + SMC stacking that turned one idea into -3R);
 *   - weekly_limit: no new trade once the week's loss reaches MAX_WEEKLY_LOSS_PCT (default 5% of week-start equity).
 *   - failed_breakout_cooldown: after a trade on a pair is stopped out, no new trade on that pair for FAILED_BREAKOUT_COOLDOWN_MIN
 *     minutes (default 240), so the engines stop re-entering the same failed move.
 * All are OFF unless turned on here (or by their env var), so existing risk settings are preserved.
 * One engine_mode_state row per switch (`protect_<key>`), no migration.
 */
export const PROTECTIONS = ["one_per_pair", "weekly_limit", "failed_breakout_cooldown"] as const;
export type Protection = (typeof PROTECTIONS)[number];

export function isProtection(value: unknown): value is Protection {
  return typeof value === "string" && (PROTECTIONS as readonly string[]).includes(value);
}

const key = (p: Protection, account: AccountKey) => `${p}:${account}`;
const rowId = (p: Protection, account: AccountKey) => `protect_${p}_${account}`;

const globalKey = Symbol.for("forex-ai.protectionSetting");
type State = { overrides: Map<string, boolean>; setThisBoot: Set<string> };
type GlobalWithState = typeof globalThis & { [globalKey]?: State };
const g = globalThis as GlobalWithState;
const state: State = g[globalKey] ?? (g[globalKey] = { overrides: new Map(), setThisBoot: new Set() });

/** The dashboard's choice, or null when it has never been set (use the env var). */
export function getProtectionOverride(p: Protection, account: AccountKey): boolean | null {
  return state.overrides.get(key(p, account)) ?? null;
}

export function setProtection(p: Protection, account: AccountKey, enabled: boolean): boolean {
  state.overrides.set(key(p, account), enabled);
  state.setThisBoot.add(key(p, account));
  const db = getOptionalDb();
  if (db) {
    const row = { id: rowId(p, account), mode: enabled ? "on" : "off", updatedAt: new Date() };
    void db
      .insert(engineModeState)
      .values(row)
      .onConflictDoUpdate({ target: engineModeState.id, set: row })
      .catch((error: unknown) => console.error("[protectionSetting] failed to persist:", error));
  }
  return enabled;
}

const HYDRATE_RETRY_DELAYS_MS = [1_000, 3_000, 10_000, 30_000, 60_000, 120_000];

/** Called once from bootstrap.ts: restores the last dashboard choices after a restart. */
export async function hydrateProtectionSettings(sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<void> {
  const db = getOptionalDb();
  if (!db) return;
  for (let attempt = 0; attempt <= HYDRATE_RETRY_DELAYS_MS.length; attempt++) {
    try {
      for (const p of PROTECTIONS) {
        for (const account of ["demo", "live"] as const) {
          const rows = await db.select().from(engineModeState).where(eq(engineModeState.id, rowId(p, account))).limit(1);
          const stored = rows[0]?.mode === "on" ? true : rows[0]?.mode === "off" ? false : null;
          if (stored !== null && !state.setThisBoot.has(key(p, account))) state.overrides.set(key(p, account), stored);
        }
      }
      return;
    } catch (error) {
      console.error(`[protectionSetting] hydrate attempt ${attempt + 1} failed:`, error);
      if (attempt < HYDRATE_RETRY_DELAYS_MS.length) await sleep(HYDRATE_RETRY_DELAYS_MS[attempt]);
    }
  }
}

/** Test-only. */
export function resetProtectionSettingsForTests(): void {
  state.overrides.clear();
  state.setThisBoot.clear();
}
