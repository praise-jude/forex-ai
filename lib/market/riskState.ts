import { getOptionalDb } from "../db/optionalClient";
import { riskDailyState as riskDailyStateTable } from "../db/tradingSchema";
import type { AccountKey } from "./types";

export interface DailyRiskState {
  dayKey: string; // YYYY-MM-DD, UTC
  startOfDayEquity: number;
  tradesOpenedToday: number;
  haltedForToday: boolean;
  /** Losing deals in a row (any symbol/origin), reset by a win. Resets to 0 the moment a
   * cooldown trips too, so a fresh streak has to build up again after the pause. */
  consecutiveLosses: number;
  /** Epoch ms the revenge-trading cooldown lifts, or null when no cooldown is active. */
  cooldownUntil: number | null;
  /** Epoch ms a halt or cooldown most recently tripped, or null if neither has ever
   * tripped today. Set once, on the trip itself -- NOT cleared when the halt/cooldown's
   * own condition later clears (day rollover, cooldown timer), only by an explicit
   * acknowledge() call. This is what forces a human to actually look at what happened
   * before DEMO/LIVE auto-execution can resume, instead of it silently resuming the
   * moment a timer/day rolls over with nobody having reviewed anything -- manual
   * confirm-mode execution is unaffected by this, since a human already reviews every
   * trade there. See requiresAcknowledgement below and autoExecutionListener.ts. */
  pausedAt: number | null;
  acknowledgedAt: number | null;
}

/** True once a halt/cooldown has tripped and hasn't yet been acknowledged since that
 * trip (a fresh trip after an earlier acknowledgement re-requires one). */
export function requiresAcknowledgement(state: DailyRiskState): boolean {
  return state.pausedAt !== null && (state.acknowledgedAt === null || state.acknowledgedAt < state.pausedAt);
}

function dayKeyFor(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

/** Best-effort upsert, fired without awaiting from every mutating method below -- a DB
 * failure must never affect risk checks. The in-memory Map stays the real, synchronous
 * source of truth (see RiskStateStore's own class doc); this is a durability backstop,
 * not a new read path. */
async function persistState(account: AccountKey, state: DailyRiskState): Promise<void> {
  const db = getOptionalDb();
  if (!db) return;
  await db
    .insert(riskDailyStateTable)
    .values({
      account,
      dayKey: state.dayKey,
      startOfDayEquity: state.startOfDayEquity,
      tradesOpenedToday: state.tradesOpenedToday,
      haltedForToday: state.haltedForToday,
      consecutiveLosses: state.consecutiveLosses,
      cooldownUntil: state.cooldownUntil !== null ? new Date(state.cooldownUntil) : null,
      pausedAt: state.pausedAt !== null ? new Date(state.pausedAt) : null,
      acknowledgedAt: state.acknowledgedAt !== null ? new Date(state.acknowledgedAt) : null,
    })
    .onConflictDoUpdate({
      target: riskDailyStateTable.account,
      set: {
        dayKey: state.dayKey,
        startOfDayEquity: state.startOfDayEquity,
        tradesOpenedToday: state.tradesOpenedToday,
        haltedForToday: state.haltedForToday,
        consecutiveLosses: state.consecutiveLosses,
        cooldownUntil: state.cooldownUntil !== null ? new Date(state.cooldownUntil) : null,
        pausedAt: state.pausedAt !== null ? new Date(state.pausedAt) : null,
        acknowledgedAt: state.acknowledgedAt !== null ? new Date(state.acknowledgedAt) : null,
      },
    });
}

/** One independent daily-risk state per account — a bad demo day never halts live
 * trading (or vice versa), since they're different accounts with different equity. */
class RiskStateStore {
  private states = new Map<AccountKey, DailyRiskState>();

  /** Reloads each account's most recently persisted state from the DB into memory --
   * called once at boot (see bootstrap.ts) so a restart doesn't silently clear a halt or
   * cooldown that's still genuinely in effect. No-ops when DATABASE_URL isn't set.
   * Deliberately does NOT special-case a stale dayKey -- current() below already
   * detects "this persisted state is from an earlier day" and starts fresh on its own,
   * the same as if the process had just never restarted. */
  async hydrate(): Promise<void> {
    const db = getOptionalDb();
    if (!db) return;
    const rows = await db.select().from(riskDailyStateTable);
    for (const row of rows) {
      if (this.states.has(row.account as AccountKey)) continue;
      this.states.set(row.account as AccountKey, {
        dayKey: row.dayKey,
        startOfDayEquity: row.startOfDayEquity,
        tradesOpenedToday: row.tradesOpenedToday,
        haltedForToday: row.haltedForToday,
        consecutiveLosses: row.consecutiveLosses,
        cooldownUntil: row.cooldownUntil?.getTime() ?? null,
        pausedAt: row.pausedAt?.getTime() ?? null,
        acknowledgedAt: row.acknowledgedAt?.getTime() ?? null,
      });
    }
  }

  /** Read-only: today's state for the account if one exists, else null. Never creates,
   * resets or persists anything -- unlike current(), safe to call from status/readiness
   * reads that can run before hydrate() has finished after a restart (see bootstrap.ts's
   * 2026-09-12 note on why an early current() call can wipe a real halt). */
  peek(nowMs: number, account: AccountKey = "live"): DailyRiskState | null {
    const existing = this.states.get(account);
    return existing && existing.dayKey === dayKeyFor(nowMs) ? existing : null;
  }

  /** Returns today's state for the account, resetting it (fresh trade count, new equity anchor) if the UTC day rolled over. */
  current(nowMs: number, currentEquity: number, account: AccountKey = "live"): DailyRiskState {
    const dayKey = dayKeyFor(nowMs);
    const existing = this.states.get(account);
    if (!existing || existing.dayKey !== dayKey) {
      const fresh: DailyRiskState = {
        dayKey,
        startOfDayEquity: currentEquity,
        tradesOpenedToday: 0,
        haltedForToday: false,
        consecutiveLosses: 0,
        cooldownUntil: null,
        pausedAt: null,
        acknowledgedAt: null,
      };
      this.states.set(account, fresh);
      void persistState(account, fresh).catch((error: unknown) => {
        console.error(`[riskState] failed to persist fresh day state for ${account}:`, error);
      });
      return fresh;
    }
    return existing;
  }

  recordTradeOpened(nowMs: number, currentEquity: number, account: AccountKey = "live"): void {
    const state = this.current(nowMs, currentEquity, account);
    state.tradesOpenedToday += 1;
    void persistState(account, state).catch((error: unknown) => {
      console.error(`[riskState] failed to persist trade-opened count for ${account}:`, error);
    });
  }

  setHaltedForToday(nowMs: number, currentEquity: number, account: AccountKey = "live"): void {
    const state = this.current(nowMs, currentEquity, account);
    state.haltedForToday = true;
    state.pausedAt = nowMs;
    void persistState(account, state).catch((error: unknown) => {
      console.error(`[riskState] failed to persist halt for ${account}:`, error);
    });
  }

  /**
   * Explicit human override -- unlike acknowledge() below (which only lifts the
   * "auto-execution stays paused" gate once a halt/cooldown has ALREADY cleared on its
   * own), this force-clears an active haltedForToday halt the SAME day it tripped,
   * before its own condition would otherwise have lifted it. There is deliberately no
   * button for this in the UI's normal flow -- see RiskGuardianBanner.tsx's own
   * "force resume" control, which requires its own explicit confirmation, separate from
   * the routine "Resume trading" acknowledge button.
   *
   * Deliberately narrow: flips only haltedForToday/pausedAt/acknowledgedAt back to their
   * untripped shape. startOfDayEquity, tradesOpenedToday, and consecutiveLosses are left
   * untouched -- this un-blocks new trades, it does NOT widen today's loss budget or
   * reset the trade-count/consecutive-loss counters, so a further loss today can still
   * re-trip haltedForToday against the same original startOfDayEquity anchor.
   */
  forceResetHaltedForToday(nowMs: number, currentEquity: number, account: AccountKey = "live"): void {
    const state = this.current(nowMs, currentEquity, account);
    state.haltedForToday = false;
    state.pausedAt = null;
    state.acknowledgedAt = null;
    void persistState(account, state).catch((error: unknown) => {
      console.error(`[riskState] failed to persist force-reset for ${account}:`, error);
    });
  }

  /**
   * A real, confirmed gap (2026-09-12): a manual deposit or withdrawal changes real
   * equity by a real amount that has nothing to do with trading performance, but this
   * store has no way to tell that apart from an actual loss -- a $116 withdrawal on a
   * ~$218 account read as a 53% "daily loss" and correctly-but-wrongly tripped the halt.
   * forceResetHaltedForToday alone doesn't fix this: it clears the halt but leaves the
   * stale pre-withdrawal startOfDayEquity in place, so the very next risk check
   * re-computes the same huge (now permanently wrong) drawdown% and immediately re-trips
   * it. This re-anchors startOfDayEquity to whatever equity actually is RIGHT NOW (an
   * explicit human confirming "this change was mine, not a loss"), and clears the halt
   * the same way forceResetHaltedForToday does -- tradesOpenedToday and consecutiveLosses
   * are left untouched, same reasoning as forceResetHaltedForToday.
   */
  reanchorStartOfDayEquity(nowMs: number, currentEquity: number, account: AccountKey = "live"): void {
    const state = this.current(nowMs, currentEquity, account);
    state.startOfDayEquity = currentEquity;
    state.haltedForToday = false;
    state.cooldownUntil = null;
    state.pausedAt = null;
    state.acknowledgedAt = null;
    void persistState(account, state).catch((error: unknown) => {
      console.error(`[riskState] failed to persist equity re-anchor for ${account}:`, error);
    });
  }

  /**
   * Automatic counterpart of reanchorStartOfDayEquity (2026-11-14, after a $260 withdrawal on
   * a ~$650 account read as a 40% "daily loss"): a broker balance deal -- a deposit (+) or a
   * withdrawal (-) -- moves the day's starting equity by the same amount, so the daily-loss
   * limit keeps measuring trading results only. A halt tripped by real trading stays tripped.
   */
  shiftStartOfDayEquity(nowMs: number, amount: number, currentEquity: number, account: AccountKey = "live"): void {
    const state = this.current(nowMs, currentEquity, account);
    state.startOfDayEquity = Math.max(0, state.startOfDayEquity + amount);
    void persistState(account, state).catch((error: unknown) => {
      console.error(`[riskState] failed to persist balance shift for ${account}:`, error);
    });
  }

  /**
   * Explicit human override -- same shape as forceResetHaltedForToday above, but for the
   * consecutive-loss cooldown instead of the daily-loss halt. There is deliberately no
   * button for this in the UI's normal flow -- see RiskGuardianBanner.tsx's own "Force
   * resume" control on the COOLDOWN ACTIVE banner, which requires its own explicit
   * confirmation, separate from the routine "Resume trading" acknowledge button.
   *
   * Deliberately narrow: flips only cooldownUntil/consecutiveLosses/pausedAt/
   * acknowledgedAt back to their untripped shape. startOfDayEquity and tradesOpenedToday
   * are left untouched, same reasoning as forceResetHaltedForToday.
   */
  forceResetCooldown(nowMs: number, currentEquity: number, account: AccountKey = "live"): void {
    const state = this.current(nowMs, currentEquity, account);
    state.cooldownUntil = null;
    state.consecutiveLosses = 0;
    state.pausedAt = null;
    state.acknowledgedAt = null;
    void persistState(account, state).catch((error: unknown) => {
      console.error(`[riskState] failed to persist cooldown force-reset for ${account}:`, error);
    });
  }

  /** Explicit human action -- the only thing that lets DEMO/LIVE auto-execution resume
   * after a halt/cooldown, see requiresAcknowledgement's own doc comment. */
  acknowledge(nowMs: number, currentEquity: number, account: AccountKey = "live"): void {
    const state = this.current(nowMs, currentEquity, account);
    state.acknowledgedAt = nowMs;
    void persistState(account, state).catch((error: unknown) => {
      console.error(`[riskState] failed to persist acknowledgement for ${account}:`, error);
    });
  }

  /**
   * Called when a deal closes (see metaApiConnection.ts's onDealAdded) -- tracks the
   * losing streak and, once it reaches `maxConsecutiveLosses`, sets a cooldown that
   * checkRiskLimits blocks new execution against until it lifts. A win (or a breakeven
   * deal, profit === 0) resets the streak without touching any active cooldown already
   * in progress.
   */
  recordTradeClosed(
    nowMs: number,
    currentEquity: number,
    profit: number,
    maxConsecutiveLosses: number,
    cooldownMinutes: number,
    account: AccountKey = "live"
  ): void {
    const state = this.current(nowMs, currentEquity, account);
    if (profit < 0) {
      state.consecutiveLosses += 1;
      if (state.consecutiveLosses >= maxConsecutiveLosses) {
        state.cooldownUntil = nowMs + cooldownMinutes * 60_000;
        state.pausedAt = nowMs;
        state.consecutiveLosses = 0;
      }
    } else if (profit > 0) {
      state.consecutiveLosses = 0;
    }
    void persistState(account, state).catch((error: unknown) => {
      console.error(`[riskState] failed to persist trade-closed update for ${account}:`, error);
    });
  }
}

const globalKey = Symbol.for("forex-ai.riskState");
type GlobalWithStore = typeof globalThis & { [globalKey]?: RiskStateStore };
const g = globalThis as GlobalWithStore;
export const riskState: RiskStateStore = g[globalKey] ?? (g[globalKey] = new RiskStateStore());
