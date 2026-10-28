import { getOptionalDb } from "../db/optionalClient";
import { engineToggleState } from "../db/tradingSchema";
import type { AccountKey } from "./types";
import { sendNotification } from "./pushNotifier";

export type ToggleableEngine = "range_engine" | "trend_continuation";

/**
 * A real dashboard on/off switch for a detection-only engine, replacing the env-var-
 * only posture Range Engine (and, on launch, Trend Continuation) shipped with -- an
 * operator request (2026-09-09) after being told "there's no button for this, only an
 * env var" for the new Trend Continuation engine. DB-persisted (unlike the Auto-Execute
 * Floor dropdown in executionPolicy.ts, which is deliberately in-memory-only) -- these
 * engines are already gated behind autopilot lock, engine mode, and every other real
 * risk check, so losing this specific override across a Railway redeploy would just
 * silently undo an explicit operator choice for no safety benefit, unlike engine mode's
 * own deliberate always-reset-to-ANALYSIS behavior.
 *
 * A row's ABSENCE means "no override yet" -- executionConfig.ts's loadExecutionConfig
 * falls back to the env var default in that case, exactly as before this feature
 * existed. This table only ever holds an EXPLICIT operator choice, never a default, so
 * there is no ambiguity between "never configured" and "explicitly turned off".
 */

const globalKey = Symbol.for("forex-ai.engineToggles");
type GlobalWithState = typeof globalThis & { [globalKey]?: Map<string, boolean> };
const g = globalThis as GlobalWithState;

// Keyed by `${account}:${engine}` -- one flat map covers every account/engine
// combination without a nested structure to keep in sync.
const overrides: Map<string, boolean> = g[globalKey] ?? (g[globalKey] = new Map());

function keyFor(account: AccountKey, engine: ToggleableEngine): string {
  return `${account}:${engine}`;
}

/** Null means "no override -- use the env var default", exactly like a missing row. */
export function getEngineToggleOverride(account: AccountKey, engine: ToggleableEngine): boolean | null {
  const key = keyFor(account, engine);
  return overrides.has(key) ? (overrides.get(key) ?? null) : null;
}

async function persistToggle(account: AccountKey, engine: ToggleableEngine, enabled: boolean): Promise<void> {
  const db = getOptionalDb();
  if (!db) return;
  const row = { id: keyFor(account, engine), enabled, updatedAt: new Date() };
  await db
    .insert(engineToggleState)
    .values(row)
    .onConflictDoUpdate({ target: engineToggleState.id, set: row })
    .catch((error: unknown) => console.error(`[engineToggles] failed to persist ${row.id}:`, error));
}

/** Explicit operator action -- sets an override that persists across restarts. There is
 * deliberately no "clear override, go back to the env var default" action exposed
 * anywhere: once an operator has made an explicit choice here, it stays explicit. */
export function setEngineToggle(account: AccountKey, engine: ToggleableEngine, enabled: boolean): void {
  overrides.set(keyFor(account, engine), enabled);
  setThisBoot.add(keyFor(account, engine));
  void persistToggle(account, engine, enabled);
}

// Keys the operator set since this process started -- a slow hydrate finishing AFTER
// such a click must not overwrite it with the older persisted value.
const setThisBoot = new Set<string>();

// Real incident (2026-10-28): after a day of redeploys the dashboard showed Range ON and
// Trend OFF -- the operator had set the opposite. A single hydrate attempt that fails
// (the DB is often slow right after a Railway restart -- see the ETIMEDOUT notes in
// bootstrap.ts) left the overrides empty, so loadExecutionConfig fell back to Railway's
// RANGE_ENGINE_ENABLED=true / TREND_CONTINUATION_ENABLED unset. Retry until it lands.
const HYDRATE_RETRY_DELAYS_MS = [1_000, 3_000, 10_000, 30_000, 60_000, 120_000, 300_000];

/** Called once from bootstrap.ts, restoring whatever was last explicitly set so a
 * restart doesn't silently drop back to the env var default. Retries with backoff (see
 * HYDRATE_RETRY_DELAYS_MS) and, if every attempt fails, raises a risk alert rather than
 * quietly running on the env defaults. No-ops silently when DATABASE_URL isn't set, same
 * as every other DB touch in this codebase. `sleep`/`onGiveUp` are injectable for tests. */
export async function hydrateEngineToggles(
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  onGiveUp: (error: unknown) => void = alertHydrateFailure
): Promise<void> {
  const db = getOptionalDb();
  if (!db) return;
  let lastError: unknown;
  for (let attempt = 0; attempt <= HYDRATE_RETRY_DELAYS_MS.length; attempt++) {
    try {
      const rows = await db.select().from(engineToggleState);
      for (const row of rows) {
        if (!setThisBoot.has(row.id)) overrides.set(row.id, row.enabled);
      }
      if (attempt > 0) console.log(`[engineToggles] hydrated on attempt ${attempt + 1}`);
      return;
    } catch (error) {
      lastError = error;
      console.error(`[engineToggles] hydrate attempt ${attempt + 1} failed:`, error);
      if (attempt < HYDRATE_RETRY_DELAYS_MS.length) await sleep(HYDRATE_RETRY_DELAYS_MS[attempt]);
    }
  }
  onGiveUp(lastError);
}

function alertHydrateFailure(error: unknown): void {
  void sendNotification({
    category: "risk_alert",
    title: "JUDE AI — Engine switches not restored",
    body:
      "After a restart the app couldn't reload your Range/Trend engine on-off choices, so it's running on the server defaults. " +
      "Open the dashboard and set the engine switches again.",
  }).catch((notifyError: unknown) => console.error("[engineToggles] failed to send hydrate-failure alert:", notifyError, error));
}

/** Only used by tests -- resets back to "no overrides" between test cases. */
export function resetEngineTogglesForTests(): void {
  overrides.clear();
  setThisBoot.clear();
}
