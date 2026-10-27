import { randomUUID } from "node:crypto";
import { getOptionalDb } from "../db/optionalClient";
import { autoExecutionAttemptLog } from "../db/tradingSchema";
import type { AutoExecutionAttemptRecord } from "./autoExecutionActivity";

/**
 * Persists every autopilot attempt record (see autoExecutionActivity.ts's recordAttempt)
 * so "why didn't that signal trade?" survives a restart -- see the table's own doc comment
 * in tradingSchema.ts for the real gap this closes.
 *
 * Unlike fillPriceCheckLog.ts's plain fire-and-forget, a failed insert is queued and
 * retried: the gap this exists for happened during a night of repeated container network
 * drops (the DB timed out in bursts), which is exactly when a one-shot write would lose
 * the record. The queue is bounded so a long outage can't grow memory without limit --
 * oldest rows are dropped first. Never throws, never blocks the caller; no-ops when
 * DATABASE_URL isn't set.
 */

const RETRY_INTERVAL_MS = 60_000;
const MAX_PENDING = 500;

type Row = typeof autoExecutionAttemptLog.$inferInsert;

const globalKey = Symbol.for("forex-ai.autoExecutionAttemptLog");
type GlobalWithState = typeof globalThis & { [globalKey]?: { pending: Row[]; timer: NodeJS.Timeout | null } };
const g = globalThis as GlobalWithState;
const state = g[globalKey] ?? (g[globalKey] = { pending: [], timer: null });

function enqueue(rows: Row[]): void {
  state.pending.push(...rows);
  if (state.pending.length > MAX_PENDING) state.pending.splice(0, state.pending.length - MAX_PENDING);
  if (!state.timer) {
    state.timer = setTimeout(() => {
      state.timer = null;
      const batch = state.pending.splice(0);
      if (batch.length > 0) write(batch);
    }, RETRY_INTERVAL_MS);
    state.timer.unref?.();
  }
}

function write(rows: Row[]): void {
  const db = getOptionalDb();
  if (!db) return;
  db.insert(autoExecutionAttemptLog)
    .values(rows)
    .onConflictDoNothing()
    .catch((error: unknown) => {
      console.error(`[autoExecutionAttemptLog] insert failed, will retry ${rows.length} row(s):`, error instanceof Error ? error.message : error);
      enqueue(rows);
    });
}

export function persistAttempt(record: AutoExecutionAttemptRecord): void {
  write([
    {
      id: randomUUID(),
      signalId: record.signalId,
      pair: record.pair,
      tier: record.tier,
      source: record.source,
      direction: record.direction,
      account: record.account,
      result: record.result,
      createdAt: new Date(record.at),
    },
  ]);
}

/** Test-only. */
export function pendingAttemptCountForTests(): number {
  return state.pending.length;
}
