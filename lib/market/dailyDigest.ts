import fs from "node:fs";
import { getPerformanceBreakdown, getPerformanceStats, tradeJournal } from "./tradeJournal";
import { sendNotification } from "./pushNotifier";
import { getEngineMode } from "./engineMode";

// Operator-set bar for "is DEMO showing enough real evidence to consider switching to
// LIVE" (2026-09-18) -- deliberately sample-size AND profitability, not win rate alone:
// VOL75's own first day showed a 75% win rate that was still net -0.84R, so win rate by
// itself would have said "ready" on genuinely bad evidence. 30/15 mirrors the same
// "single digits is noise" reasoning the VOL75 90-day-vs-180-day backtest comparison
// already established (5 trades looked great at 80% win rate, 8.0 PF; the fuller
// 180-day sample told the real story at 42.9%/1.50 PF).
const READINESS_MIN_TOTAL_TRADES = 30;
const READINESS_MIN_PAIR_TRADES = 15;
const READINESS_TRACKED_PAIR = "VOL75";

// Runtime state, not source -- survives a restart so a redeploy right at the daily
// boundary can't cause a duplicate (or missed) digest. Same on-disk-JSON-file
// convention as weeklyDigest.ts's own state file.
const STORE_FILE = process.env.DAILY_DIGEST_STORE_FILE ?? ".daily-digest-state.json";

interface DigestState {
  lastSentDayKey: string | null;
}

function readState(): DigestState {
  try {
    // turbopackIgnore: STORE_FILE is an operator-configured path (often outside the
    // project directory, e.g. a Railway persistent volume) -- not something to trace
    // and bundle the whole project around.
    const raw = fs.readFileSync(/* turbopackIgnore: true */ STORE_FILE, "utf-8");
    return JSON.parse(raw) as DigestState;
  } catch {
    // Missing file (first boot) or corrupt content -- start fresh rather than crash
    // the whole server over a runtime-state file, same philosophy as weeklyDigest.ts.
    return { lastSentDayKey: null };
  }
}

function writeState(state: DigestState): void {
  fs.writeFileSync(STORE_FILE, JSON.stringify(state, null, 2));
}

/** Calendar day key in UTC (e.g. "2026-08-16") -- used purely as a "have we already
 * sent today's digest" comparison key, not for display. */
export function isoDayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

// A fixed UTC anchor, not localized to the operator's own timezone -- same honest-
// simplification posture as weeklyDigest.ts's own WEEKLY_ANCHOR_HOUR_UTC. 20:00 UTC is
// a reasonable "trading day is winding down" moment across a wide span of timezones,
// not a claim that it's actually evening wherever the operator happens to be.
const DAILY_ANCHOR_HOUR_UTC = 20;

/** True from the anchor hour through the rest of that UTC day -- checked against an
 * hourly poll rather than trying to fire a `setInterval` timed to exactly 24 hours
 * (which wouldn't survive a redeploy cleanly), same reasoning as
 * weeklyDigest.ts's own isPastWeeklyAnchor. */
export function isPastDailyAnchor(date: Date): boolean {
  return date.getUTCHours() >= DAILY_ANCHOR_HOUR_UTC;
}

function startOfUtcDay(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

function sumR(entries: { rMultiple: number | null }[]): number {
  return entries.reduce((sum, e) => sum + (e.rMultiple ?? 0), 0);
}

/** All-time (not just today) DEMO-account progress toward READINESS_MIN_TOTAL_TRADES/
 * READINESS_MIN_PAIR_TRADES -- only meaningful while still on DEMO, so buildDigestMessage
 * omits this line entirely once the operator has switched to LIVE. */
function buildReadinessLine(): string | null {
  if (getEngineMode() !== "demo") return null;

  const demoEntries = tradeJournal.all().filter((e) => e.account === "demo");
  const totalCount = demoEntries.length;
  const totalR = sumR(demoEntries);

  const pairEntries = demoEntries.filter((e) => e.pair === READINESS_TRACKED_PAIR);
  const pairCount = pairEntries.length;
  const pairR = sumR(pairEntries);

  const totalReady = totalCount >= READINESS_MIN_TOTAL_TRADES && totalR > 0;
  const pairReady = pairCount >= READINESS_MIN_PAIR_TRADES && pairR > 0;

  if (totalReady && pairReady) {
    return `Live readiness: MET -- ${totalCount} demo trades (${totalR >= 0 ? "+" : ""}${totalR.toFixed(1)}R), ${READINESS_TRACKED_PAIR} ${pairCount} trades (${pairR >= 0 ? "+" : ""}${pairR.toFixed(1)}R). Real evidence now supports considering LIVE.`;
  }
  const totalRPart = totalCount > 0 ? ` (${totalR >= 0 ? "+" : ""}${totalR.toFixed(1)}R)` : "";
  const pairRPart = pairCount > 0 ? ` (${pairR >= 0 ? "+" : ""}${pairR.toFixed(1)}R)` : "";
  return `Live readiness: ${totalCount}/${READINESS_MIN_TOTAL_TRADES} demo trades${totalRPart}, ${READINESS_TRACKED_PAIR} ${pairCount}/${READINESS_MIN_PAIR_TRADES}${pairRPart}. Not enough evidence yet${totalR < 0 || pairR < 0 ? " (currently net negative)" : ""}.`;
}

function buildDigestMessage(now: Date): { title: string; body: string } {
  const cutoff = startOfUtcDay(now);
  const todaysEntries = tradeJournal.live().filter((e) => e.closedAt >= cutoff);
  const stats = getPerformanceStats(todaysEntries);

  const readinessLine = buildReadinessLine();

  if (stats.count === 0) {
    const body = readinessLine ? `No closed trades today.\n${readinessLine}` : "No closed trades today.";
    return { title: "Daily Auto Pilot digest", body };
  }

  const rPart = stats.averageR === null ? "" : ` ${stats.averageR >= 0 ? "+" : ""}${stats.averageR.toFixed(1)}R avg`;
  let body = `${stats.count} trade${stats.count === 1 ? "" : "s"} today: ${stats.winRate.toFixed(0)}% win rate.${rPart}`;

  // Per-pair breakdown -- the aggregate line above answers "am I profitable today", this
  // answers "which pair is that actually coming from" without the operator having to ask
  // for it separately, same reasoning getPerformanceBreakdown's own doc comment gives.
  // Only shown once more than one pair traded today; a single-pair day would just repeat
  // the aggregate line above.
  const byPair = getPerformanceBreakdown(todaysEntries, "pair");
  const pairLines = Object.entries(byPair)
    .sort(([, a], [, b]) => b.count - a.count)
    .map(([pair, s]) => {
      const pairRPart = s.averageR === null ? "" : ` ${s.averageR >= 0 ? "+" : ""}${s.averageR.toFixed(1)}R`;
      return `  ${pair}: ${s.count}t, ${s.winRate.toFixed(0)}% win${pairRPart}`;
    });
  if (pairLines.length > 1) {
    body += `\n${pairLines.join("\n")}`;
  }
  if (readinessLine) {
    body += `\n${readinessLine}`;
  }

  return { title: "Daily Auto Pilot digest", body };
}

async function tick(): Promise<void> {
  const now = new Date();
  const dayKey = isoDayKey(now);
  const state = readState();
  if (state.lastSentDayKey === dayKey) return;
  if (!isPastDailyAnchor(now)) return;

  const { title, body } = buildDigestMessage(now);
  await sendNotification({ category: "daily_digest", title, body });
  writeState({ lastSentDayKey: dayKey });
}

// Checked hourly, not daily -- same "coarse timer compared against a persisted day key
// is far more restart/redeploy-safe than timing a literal 24h setInterval" reasoning as
// weeklyDigest.ts.
const POLL_INTERVAL_MS = 60 * 60 * 1000;

const globalKey = Symbol.for("forex-ai.dailyDigest");
type GlobalWithState = typeof globalThis & { [globalKey]?: { started: boolean } };
const g = globalThis as GlobalWithState;
const globalState = g[globalKey] ?? (g[globalKey] = { started: false });

export function startDailyDigest(): void {
  if (globalState.started) return;
  globalState.started = true;

  void tick();
  setInterval(() => {
    void tick();
  }, POLL_INTERVAL_MS);
}
