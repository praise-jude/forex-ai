import { desc, eq } from "drizzle-orm";
import { getOptionalDb } from "../db/optionalClient";
import { executedTrades as executedTradesTable } from "../db/tradingSchema";
import type { AccountKey, ExecutedTrade, Timeframe } from "./types";

type AttemptInput = Omit<ExecutedTrade, "status" | "filledEntry" | "brokerPositionId" | "brokerOrderId" | "rejectReason" | "filledAt">;

/** Best-effort inserts/updates, fired without awaiting from recordAttempt/markFilled/
 * markRejected below -- a DB failure must never affect execution, same "log, don't
 * throw" philosophy as pushNotifier.ts's sends. The in-memory Map stays the real,
 * synchronous source of truth (see PositionStore's own class doc on why recordAttempt
 * must run synchronously) -- these are a durability backstop, not a new read path. */
async function persistAttempt(record: ExecutedTrade): Promise<void> {
  const db = getOptionalDb();
  if (!db) return;
  await db
    .insert(executedTradesTable)
    .values({
      id: record.id,
      signalId: record.signalId,
      account: record.account,
      pair: record.pair,
      timeframe: record.timeframe,
      direction: record.direction,
      requestedLots: record.requestedLots,
      requestedEntry: record.requestedEntry,
      stopLoss: record.stopLoss,
      takeProfit: record.takeProfit,
      takeProfit2: record.takeProfit2,
      status: record.status,
      riskPct: record.riskPct,
      attemptedAt: new Date(record.attemptedAt),
    })
    .onConflictDoNothing();
}

async function persistFilled(record: ExecutedTrade): Promise<void> {
  const db = getOptionalDb();
  if (!db) return;
  await db
    .update(executedTradesTable)
    .set({
      status: "filled",
      filledEntry: record.filledEntry,
      brokerPositionId: record.brokerPositionId,
      brokerOrderId: record.brokerOrderId,
      filledAt: record.filledAt !== undefined ? new Date(record.filledAt) : undefined,
      // Cleared for a fill found after a lost-reply "rejection" (see lostFillRecovery.ts).
      rejectReason: null,
    })
    .where(eq(executedTradesTable.id, record.id));
}

async function persistRejected(record: ExecutedTrade): Promise<void> {
  const db = getOptionalDb();
  if (!db) return;
  await db
    .update(executedTradesTable)
    .set({ status: "rejected", rejectReason: record.rejectReason })
    .where(eq(executedTradesTable.id, record.id));
}

async function persistLevels(record: ExecutedTrade): Promise<void> {
  const db = getOptionalDb();
  if (!db) return;
  await db
    .update(executedTradesTable)
    .set({ stopLoss: record.stopLoss, takeProfit: record.takeProfit })
    .where(eq(executedTradesTable.id, record.id));
}

// Bounds the audit ledger so a long-running process doesn't grow this (and the
// /api/signals payload that serializes all of it) unbounded -- generous relative to
// realistic trade volume (a handful of trades/day), so this only ever prunes ancient
// history. See PositionStore.prune()'s own comment for why this is safe with respect to
// hasExecuted()'s idempotency guard.
const MAX_RECORDS = 1000;

/**
 * The execution audit ledger — "why did we take this trade" (which signal, intended
 * risk %, requested vs filled). NOT a live-position mirror: what's actually open right
 * now with live P/L comes from the broker's own terminal state, not this store.
 *
 * Keyed by `account:signalId`, not just `signalId` — the same signal can legitimately be
 * attempted once per account (e.g. auto-fired on demo, and separately, manually, on live)
 * without those two attempts shadowing each other's idempotency guard.
 */
class PositionStore {
  private byKey = new Map<string, ExecutedTrade>();

  private key(signalId: string, account: AccountKey): string {
    return `${account}:${signalId}`;
  }

  /** Empties the in-memory ledger. For tests only: the real ledger is never cleared while the app runs. */
  clearForTests(): void {
    this.byKey.clear();
  }

  /** True once a signal has been attempted for this account, regardless of outcome. */
  hasExecuted(signalId: string, account: AccountKey = "live"): boolean {
    return this.byKey.has(this.key(signalId, account));
  }

  /**
   * Reserves the signal id (for its account) in "pending" status. Must be called
   * synchronously — before the first `await` of the broker call — so it's race-free
   * against Node's single-threaded execution and can't double-fire on a duplicate event
   * delivery.
   */
  recordAttempt(input: AttemptInput): ExecutedTrade {
    const record: ExecutedTrade = { ...input, status: "pending" };
    this.byKey.set(this.key(input.signalId, input.account), record);
    this.prune();
    void persistAttempt(record).catch((error: unknown) => {
      console.error(`[positionStore] failed to persist attempt ${record.id}:`, error);
    });
    return record;
  }

  /** Reloads the most recent records from the DB into memory -- called once at boot (see
   * bootstrap.ts) so hasExecuted()'s idempotency guard and the dashboard's execution
   * ledger both survive a restart. No-ops when DATABASE_URL isn't set. Bypasses
   * recordAttempt() deliberately -- these rows already exist in the DB, so re-persisting
   * them on load would just be a wasted round trip. */
  async hydrate(): Promise<void> {
    const db = getOptionalDb();
    if (!db) return;
    const rows = await db.select().from(executedTradesTable).orderBy(desc(executedTradesTable.attemptedAt)).limit(MAX_RECORDS);
    for (const row of rows) {
      const record: ExecutedTrade = {
        id: row.id,
        signalId: row.signalId,
        account: row.account as AccountKey,
        pair: row.pair as ExecutedTrade["pair"],
        timeframe: row.timeframe as ExecutedTrade["timeframe"],
        direction: row.direction as ExecutedTrade["direction"],
        requestedLots: row.requestedLots,
        requestedEntry: row.requestedEntry,
        filledEntry: row.filledEntry ?? undefined,
        stopLoss: row.stopLoss,
        takeProfit: row.takeProfit,
        takeProfit2: row.takeProfit2,
        status: row.status as ExecutedTrade["status"],
        brokerPositionId: row.brokerPositionId ?? undefined,
        brokerOrderId: row.brokerOrderId ?? undefined,
        rejectReason: row.rejectReason ?? undefined,
        riskPct: row.riskPct,
        attemptedAt: row.attemptedAt.getTime(),
        filledAt: row.filledAt?.getTime(),
      };
      const key = this.key(record.signalId, record.account);
      if (!this.byKey.has(key)) this.byKey.set(key, record);
    }
  }

  /**
   * Drops the oldest-attempted entries once the ledger exceeds MAX_RECORDS. Safe with
   * respect to hasExecuted()'s idempotency guard: a signal can only ever reach
   * attemptExecution() while it still exists in signalStore, which itself prunes after
   * 4 hours (see signalStore.ts's STALE_AFTER_MS) -- by the time an entry here is old
   * enough to be evicted, the signal it was guarding is already unreachable via the
   * normal execute route (signalStore.get() returns undefined first), so eviction can
   * never actually reopen a duplicate-execution window in practice.
   */
  private prune(): void {
    if (this.byKey.size <= MAX_RECORDS) return;
    const entries = Array.from(this.byKey.entries()).sort((a, b) => a[1].attemptedAt - b[1].attemptedAt);
    const excess = entries.length - MAX_RECORDS;
    for (let i = 0; i < excess; i++) this.byKey.delete(entries[i][0]);
  }

  markFilled(
    signalId: string,
    update: { filledEntry: number; brokerPositionId?: string; brokerOrderId?: string; filledAt: number },
    account: AccountKey = "live"
  ): void {
    const record = this.byKey.get(this.key(signalId, account));
    if (!record) return;
    record.status = "filled";
    record.filledEntry = update.filledEntry;
    record.brokerPositionId = update.brokerPositionId;
    record.brokerOrderId = update.brokerOrderId;
    record.filledAt = update.filledAt;
    record.rejectReason = undefined;
    void persistFilled(record).catch((error: unknown) => {
      console.error(`[positionStore] failed to persist fill ${record.id}:`, error);
    });
  }

  /**
   * Frees a signal id whose attempt was REJECTED, so the autopilot can try the same signal
   * again. Only ever called for a rejection that provably never reached the broker (see
   * autoExecutionListener.ts's isNotConnectedRejection): a London breakout signal id is
   * deterministic per pair/direction/day, so a rejection left in the ledger blocked that
   * pair's breakout for the entire day (hasExecuted stayed true). A filled or still-pending
   * record is never released. Returns whether a record was released.
   */
  releaseRejected(signalId: string, account: AccountKey = "live"): boolean {
    const key = this.key(signalId, account);
    if (this.byKey.get(key)?.status !== "rejected") return false;
    this.byKey.delete(key);
    return true;
  }

  markRejected(signalId: string, rejectReason: string, account: AccountKey = "live"): void {
    const record = this.byKey.get(this.key(signalId, account));
    if (!record) return;
    record.status = "rejected";
    record.rejectReason = rejectReason;
    void persistRejected(record).catch((error: unknown) => {
      console.error(`[positionStore] failed to persist rejection ${record.id}:`, error);
    });
  }

  /**
   * Called only after a real, operator-initiated broker modify succeeds (see
   * app/api/positions/[id]/modify) -- updates the SAME stopLoss/takeProfit fields
   * positionManager.ts's own R-multiple/break-even/trailing-arm math reads, and
   * recordJournalOutcome (metaApiConnection.ts) reads at close for the trade's final
   * R-multiple. Deliberate: once the operator hand-adjusts a level, that IS the real
   * risk on the trade from that point on -- both the live management math and the
   * eventual journal entry should reflect what actually happened, not a stale
   * entry-time snapshot. No-op if the position isn't tracked (opened outside this app).
   */
  updateLevels(brokerPositionId: string, account: AccountKey, updates: { stopLoss?: number; takeProfit?: number }): void {
    const record = this.all().find((t) => t.account === account && t.status === "filled" && t.brokerPositionId === brokerPositionId);
    if (!record) return;
    if (updates.stopLoss !== undefined) record.stopLoss = updates.stopLoss;
    if (updates.takeProfit !== undefined) record.takeProfit = updates.takeProfit;
    void persistLevels(record).catch((error: unknown) => {
      console.error(`[positionStore] failed to persist level update ${record.id}:`, error);
    });
  }

  all(): ExecutedTrade[] {
    return Array.from(this.byKey.values()).sort((a, b) => b.attemptedAt - a.attemptedAt);
  }

  /** Filled trades for the given account whose attempt falls on the given UTC day. */
  tradesOnDay(dayKey: string, account: AccountKey = "live"): ExecutedTrade[] {
    return this.all().filter(
      (trade) =>
        trade.account === account &&
        trade.status === "filled" &&
        new Date(trade.attemptedAt).toISOString().slice(0, 10) === dayKey
    );
  }

  /** When THIS app placed the trade behind a given broker position id -- the same join
   * /api/positions's own route does inline for OpenPosition.openedAt (getOpenPositions
   * itself is a raw broker read with no notion of "when", see that type's own doc
   * comment). Factored out here so metaApiConnection.ts's candle-close loop can do the
   * same enrichment for the duration-caution push-notification check without duplicating
   * the route's join logic a second time. Undefined for a position opened directly on
   * the broker outside either app, same as the route's own fallback. */
  openedAtForBrokerPosition(brokerPositionId: string): number | undefined {
    return this.all().find(
      (trade) => trade.status === "filled" && trade.brokerPositionId === brokerPositionId && trade.filledAt !== undefined
    )?.filledAt;
  }

  /** Same join as openedAtForBrokerPosition, for the timeframe this app's own signal
   * engine originally evaluated the trade on -- needed to re-check the EXACT original
   * setup later (see positionRiskNarration.ts's assessSetupValidity), since re-running
   * the SMC/Signer B pipeline on the wrong timeframe would answer a different question
   * than "is the setup I actually entered still valid". Undefined for a position opened
   * directly on the broker outside the app, same as openedAtForBrokerPosition. */
  timeframeForBrokerPosition(brokerPositionId: string): Timeframe | undefined {
    return this.all().find((trade) => trade.status === "filled" && trade.brokerPositionId === brokerPositionId)?.timeframe;
  }

  /** Same join as timeframeForBrokerPosition, for the originating signal's own id --
   * used to look up its original confidence at entry (see tradeJournal.ts's
   * getPendingContext) for positionRiskNarration.ts's "weakened" setup-validity state. */
  signalIdForBrokerPosition(brokerPositionId: string): string | undefined {
    return this.all().find((trade) => trade.status === "filled" && trade.brokerPositionId === brokerPositionId)?.signalId;
  }
}

const globalKey = Symbol.for("forex-ai.positionStore");
type GlobalWithStore = typeof globalThis & { [globalKey]?: PositionStore };
const g = globalThis as GlobalWithStore;

export const positionStore: PositionStore = g[globalKey] ?? (g[globalKey] = new PositionStore());
