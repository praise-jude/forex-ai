import { randomUUID } from "node:crypto";
import { retryingInsert } from "../db/retryingInsert";
import { autoExecutionAttemptLog } from "../db/tradingSchema";
import type { AutoExecutionAttemptRecord } from "./autoExecutionActivity";

/**
 * Persists every autopilot attempt record (see autoExecutionActivity.ts's recordAttempt)
 * so "why didn't that signal trade?" survives a restart -- see the table's own doc comment
 * in tradingSchema.ts for the real gap this closes. A failed insert is retried rather than
 * dropped (retryingInsert.ts): the gap this exists for happened during a night of repeated
 * DB timeouts, exactly when a one-shot write would lose the record too.
 */
export function persistAttempt(record: AutoExecutionAttemptRecord): void {
  retryingInsert("autoExecutionAttemptLog", autoExecutionAttemptLog, [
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
