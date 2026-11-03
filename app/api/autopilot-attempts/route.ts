import { desc, gte } from "drizzle-orm";
import { getOptionalDb } from "@/lib/db/optionalClient";
import { autoExecutionAttemptLog, spreadBlockLog } from "@/lib/db/tradingSchema";
import { isFromDisabledEngine } from "@/lib/market/signalVisibility";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Read-only: every autopilot attempt and spread block from the durable logs (2026-11-03,
 * when five restarts in a day wiped the in-memory trail and nobody could say why that
 * day's signals never traded). `?days=` up to 30, default 7. A switched-off engine's
 * attempts stay out, the same as every other operator screen (signalVisibility.ts).
 */
export async function GET(request: Request) {
  const db = getOptionalDb();
  if (!db) return Response.json({ error: "no_database" }, { status: 503 });

  const requested = Number(new URL(request.url).searchParams.get("days") ?? 7);
  const days = Number.isFinite(requested) ? Math.min(Math.max(requested, 1), MAX_DAYS) : 7;
  const since = new Date(Date.now() - days * DAY_MS);

  const attemptRows = await db
    .select()
    .from(autoExecutionAttemptLog)
    .where(gte(autoExecutionAttemptLog.createdAt, since))
    .orderBy(desc(autoExecutionAttemptLog.createdAt))
    .limit(500);
  const attempts = attemptRows.filter((row) => !isFromDisabledEngine({ source: row.source as "smc" }));

  const counts: Record<string, number> = {};
  for (const row of attempts) {
    const key = row.result.startsWith("rejected:") ? "rejected" : row.result.startsWith("error:") ? "error" : row.result;
    counts[key] = (counts[key] ?? 0) + 1;
  }

  const spreadBlocks = await db
    .select()
    .from(spreadBlockLog)
    .where(gte(spreadBlockLog.createdAt, since))
    .orderBy(desc(spreadBlockLog.createdAt))
    .limit(200);

  return Response.json({ days, counts, attempts: attempts.slice(0, 200), spreadBlocks });
}
