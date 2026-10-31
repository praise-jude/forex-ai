import { eq } from "drizzle-orm";
import { getOptionalDb } from "../db/optionalClient";
import { engineModeState } from "../db/tradingSchema";
import { closePosition, getOpenPositions } from "./metaApiConnection";
import { sendNotification } from "./pushNotifier";
import { MANUAL_IDEA_CHANNEL, MANUAL_IDEA_SOUND } from "./manualIdeaAlerts";
import { formatPrice } from "./format";
import type { OpenPosition } from "./types";

/**
 * "Protect small wins" (operator request 2026-10-31, small account): a profit alert that
 * rings the phone once an open trade is up by $X, an optional auto-close at +$Y, and the
 * Lock-profit level used by /api/positions/[id]/lock-profit. Settings persist as extra
 * rows in engine_mode_state (same no-migration approach as riskSetting.ts). The alert is
 * on by default at +$1; auto-close is OFF by default -- it cuts every winner short while
 * losers still run to the full stop, so it's strictly the operator's opt-in.
 */

export interface ProfitGuardSettings {
  /** Ring the phone when a trade's open profit reaches this many dollars; 0 = off. */
  alertUsd: number;
  /** Close the trade automatically at this profit; 0 = off. */
  autoCloseUsd: number;
}

export const PROFIT_GUARD_STEP = 0.5;
export const PROFIT_GUARD_MAX = 100;
const DEFAULTS: ProfitGuardSettings = { alertUsd: 1, autoCloseUsd: 0 };
const ROW = { alertUsd: "profit_alert_usd", autoCloseUsd: "auto_close_profit_usd" } as const;

// Fraction of the trade's current open profit (in price) that Lock profit secures.
export const LOCK_FRACTION = 0.5;

const globalKey = Symbol.for("forex-ai.profitGuard");
type State = {
  settings: ProfitGuardSettings;
  alerted: Set<string>;
  closing: Map<string, number>;
  started: boolean;
};
type GlobalWithState = typeof globalThis & { [globalKey]?: State };
const g = globalThis as GlobalWithState;
const state: State = g[globalKey] ?? (g[globalKey] = { settings: { ...DEFAULTS }, alerted: new Set(), closing: new Map(), started: false });

export function normalizeUsd(value: number): number | null {
  if (!Number.isFinite(value)) return null;
  const snapped = Math.round(value / PROFIT_GUARD_STEP) * PROFIT_GUARD_STEP;
  return Math.min(PROFIT_GUARD_MAX, Math.max(0, snapped));
}

export function getProfitGuardSettings(): ProfitGuardSettings {
  return { ...state.settings };
}

export function setProfitGuardSettings(patch: Partial<ProfitGuardSettings>): ProfitGuardSettings {
  const db = getOptionalDb();
  for (const key of ["alertUsd", "autoCloseUsd"] as const) {
    const raw = patch[key];
    if (raw === undefined) continue;
    const value = normalizeUsd(raw);
    if (value === null) continue;
    state.settings[key] = value;
    if (db) {
      const row = { id: ROW[key], mode: String(value), updatedAt: new Date() };
      void db
        .insert(engineModeState)
        .values(row)
        .onConflictDoUpdate({ target: engineModeState.id, set: row })
        .catch((error: unknown) => console.error(`[profitGuard] failed to persist ${key}:`, error));
    }
  }
  return getProfitGuardSettings();
}

/**
 * Stop-loss level that locks in LOCK_FRACTION of the trade's current open profit, or a
 * reason it can't (not in profit, or the existing stop already locks at least that much).
 * Pure -- the route validates and sends it to the broker.
 */
export function lockProfitLevel(p: Pick<OpenPosition, "direction" | "openPrice" | "currentPrice" | "stopLoss">): { stopLoss: number } | { error: string } {
  const long = p.direction === "long";
  const gain = long ? p.currentPrice - p.openPrice : p.openPrice - p.currentPrice;
  if (!(gain > 0)) return { error: "This trade isn't in profit yet, so there's nothing to lock." };
  const level = long ? p.openPrice + gain * LOCK_FRACTION : p.openPrice - gain * LOCK_FRACTION;
  if (p.stopLoss !== undefined && (long ? p.stopLoss >= level : p.stopLoss <= level)) {
    return { error: "Your stop loss already locks in at least this much profit." };
  }
  return { stopLoss: level };
}

const money = (n: number) => `$${n.toFixed(2)}`;

async function checkOnce(): Promise<void> {
  const { alertUsd, autoCloseUsd } = state.settings;
  const positions = getOpenPositions("live");
  const openIds = new Set(positions.map((p) => p.id));
  // Forget positions that have closed so the sets don't grow forever.
  for (const id of state.alerted) if (!openIds.has(id)) state.alerted.delete(id);
  for (const id of state.closing.keys()) if (!openIds.has(id)) state.closing.delete(id);

  for (const p of positions) {
    const side = p.direction === "long" ? "BUY" : "SELL";
    if (autoCloseUsd > 0 && p.profit >= autoCloseUsd) {
      // One attempt per minute per position, so a broker refusal can't become a loop.
      if (Date.now() - (state.closing.get(p.id) ?? 0) < 60_000) continue;
      state.closing.set(p.id, Date.now());
      const result = await closePosition(p.id, "live");
      void sendNotification({
        category: "profit_alert",
        title: result.success ? `✅ Profit taken: ${side} ${p.pair} +${money(p.profit)}` : `⚠ Couldn't auto-close ${p.pair}`,
        body: result.success
          ? `Auto-closed at ${formatPrice(p.pair, p.currentPrice)} because profit reached your +${money(autoCloseUsd)} auto-close level.`
          : `Tried to take +${money(p.profit)} but the broker refused (${result.message ?? "unknown"}). Close it by hand if you want the profit.`,
        data: { type: "profit_auto_close", positionId: p.id, pair: p.pair },
        sound: MANUAL_IDEA_SOUND,
        channelId: MANUAL_IDEA_CHANNEL,
      });
      continue;
    }
    if (alertUsd > 0 && p.profit >= alertUsd && !state.alerted.has(p.id)) {
      state.alerted.add(p.id);
      void sendNotification({
        category: "profit_alert",
        title: `💰 Jude, you're +${money(p.profit)} on ${p.pair} — take it?`,
        body: `${side} ${p.pair} is in profit. Open the app → Open positions → "Lock profit" (can't turn into a loss) or "Close now" (bank it).`,
        data: { type: "profit_alert", positionId: p.id, pair: p.pair },
        sound: MANUAL_IDEA_SOUND,
        channelId: MANUAL_IDEA_CHANNEL,
      });
    }
  }
}

const CHECK_INTERVAL_MS = 15_000;
const HYDRATE_RETRY_DELAYS_MS = [1_000, 3_000, 10_000, 30_000, 60_000];

async function hydrate(): Promise<void> {
  const db = getOptionalDb();
  if (!db) return;
  for (let attempt = 0; attempt <= HYDRATE_RETRY_DELAYS_MS.length; attempt++) {
    try {
      for (const key of ["alertUsd", "autoCloseUsd"] as const) {
        const rows = await db.select().from(engineModeState).where(eq(engineModeState.id, ROW[key])).limit(1);
        const value = rows[0] ? normalizeUsd(Number(rows[0].mode)) : null;
        if (value !== null) state.settings[key] = value;
      }
      return;
    } catch (error) {
      console.error(`[profitGuard] hydrate attempt ${attempt + 1} failed:`, error);
      if (attempt < HYDRATE_RETRY_DELAYS_MS.length) await new Promise((r) => setTimeout(r, HYDRATE_RETRY_DELAYS_MS[attempt]));
    }
  }
}

/** Called once from bootstrap.ts. */
export function startProfitGuard(): void {
  if (state.started) return;
  state.started = true;
  void hydrate();
  setInterval(() => {
    void checkOnce().catch((error: unknown) => console.error("[profitGuard] check failed:", error));
  }, CHECK_INTERVAL_MS);
}

/** Test-only. */
export function resetProfitGuardForTests(): void {
  state.settings = { ...DEFAULTS };
  state.alerted.clear();
  state.closing.clear();
}
export const checkProfitGuardOnceForTests = checkOnce;
