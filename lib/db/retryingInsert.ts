import type { PgTable } from "drizzle-orm/pg-core";
import { getOptionalDb } from "./optionalClient";

/**
 * Best-effort insert for APPEND-ONLY log tables, with a retry queue. Built 2026-10-27 after a
 * night of repeated container network drops: the DB timed out in bursts (~170 failed writes,
 * mostly evaluation_log), and every one of those rows was simply lost because the old
 * fire-and-forget inserts gave up on the first error.
 *
 * A failed batch is queued per table and retried once a minute until it lands; the queue is
 * bounded (oldest rows dropped first) so a long outage can't grow memory without limit.
 * Retries use ON CONFLICT DO NOTHING, so a row whose first attempt actually landed (a timeout
 * after the write) is never duplicated -- which is also exactly why this is ONLY for tables
 * whose rows carry their own unique id and are never updated afterwards. Live-state upserts
 * (risk_daily_state, executed_trades, journal entries) must NOT use this: replaying an older
 * copy could overwrite newer state, and the in-memory stores are their source of truth anyway.
 *
 * Never throws, never blocks the caller. No-ops when DATABASE_URL isn't set.
 */

const RETRY_INTERVAL_MS = 60_000;
const MAX_PENDING_PER_TABLE = 500;

interface Queue {
  label: string;
  table: PgTable;
  rows: Record<string, unknown>[];
  timer: NodeJS.Timeout | null;
}

const globalKey = Symbol.for("forex-ai.retryingInsert");
type GlobalWithQueues = typeof globalThis & { [globalKey]?: Map<PgTable, Queue> };
const g = globalThis as GlobalWithQueues;
const queues: Map<PgTable, Queue> = g[globalKey] ?? (g[globalKey] = new Map());

export function retryingInsert<T extends PgTable>(label: string, table: T, rows: T["$inferInsert"][]): void {
  if (rows.length === 0) return;
  write(label, table, rows as Record<string, unknown>[]);
}

function write(label: string, table: PgTable, rows: Record<string, unknown>[]): void {
  const db = getOptionalDb();
  if (!db) return;
  db.insert(table)
    .values(rows)
    .onConflictDoNothing()
    .catch((error: unknown) => {
      console.error(`[${label}] insert failed, will retry ${rows.length} row(s):`, error instanceof Error ? error.message : error);
      enqueue(label, table, rows);
    });
}

function enqueue(label: string, table: PgTable, rows: Record<string, unknown>[]): void {
  let queue = queues.get(table);
  if (!queue) {
    queue = { label, table, rows: [], timer: null };
    queues.set(table, queue);
  }
  queue.rows.push(...rows);
  if (queue.rows.length > MAX_PENDING_PER_TABLE) queue.rows.splice(0, queue.rows.length - MAX_PENDING_PER_TABLE);
  if (queue.timer) return;
  const q = queue;
  q.timer = setTimeout(() => {
    q.timer = null;
    const batch = q.rows.splice(0);
    if (batch.length > 0) write(q.label, q.table, batch);
  }, RETRY_INTERVAL_MS);
  q.timer.unref?.();
}

/** Test-only. */
export function pendingRowCountForTests(table: PgTable): number {
  return queues.get(table)?.rows.length ?? 0;
}
