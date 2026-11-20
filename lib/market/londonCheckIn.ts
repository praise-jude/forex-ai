import { and, eq, gte } from "drizzle-orm";
import { getOptionalDb } from "../db/optionalClient";
import { autoExecutionAttemptLog } from "../db/tradingSchema";
import { getAutoExecutionActivity } from "./autoExecutionActivity";
import { loadExecutionConfig } from "./executionConfig";
import { growthLadder } from "./growthLadder";
import { tradeJournal } from "./tradeJournal";
import { allBlockedOutcomes } from "./blockedOutcomeStore";
import { breakoutSignalId } from "./breakoutEngine";
import { readSentMarker, writeSentMarker } from "./sentMarker";
import { isAutopilotLocked } from "./autopilotLock";
import { candleStore } from "./candleStore";
import { getEngineMode, type EngineMode } from "./engineMode";
import { londonRange, type LondonRange } from "./londonRange";
import { positionStore } from "./positionStore";
import { sendNotification } from "./pushNotifier";
import { riskState } from "./riskState";
import { BREAKOUT_SIGNAL_ID_PREFIX, LONDON_RANGE_END_HOUR_UTC, LONDON_TRADE_END_HOUR_UTC, TOKYO_SIGNAL_ID_PREFIX } from "./strategies/candidates";
import { AUTO_EXECUTION_EXCLUDED_PAIRS, PAIRS, type Candle, type Pair } from "./types";

/**
 * The London check-in (operator request 2026-11-08): one message each weekday once the
 * London breakout's window has closed, saying what it did on every pair -- traded, no break,
 * or a break it skipped and why -- and flagging anything that silently stopped it: missing
 * price data, or the autopilot not being able to trade at all. Reports only; never trades.
 */

export interface PairCheckIn {
  pair: Pair;
  range: LondonRange;
  /** 15m bars received in the 07:00-10:59 UTC window (16 when nothing is missing). */
  windowBars: number;
  traded: { direction: "long" | "short" } | null;
  /** The autopilot's own result for today's break, when it tried and didn't fill. */
  attemptResult: string | null;
  /** The plain-words reason the break was skipped or blocked (blockedOutcomeStore), when one was recorded:
   * "minimum lot 0.01 would risk $5.20, above the 2% cap" instead of a bare "skipped sizing". */
  attemptReason?: string | null;
}

export interface AutopilotState {
  mode: EngineMode;
  locked: boolean;
  halted: boolean;
}

const WINDOW_BARS = (LONDON_TRADE_END_HOUR_UTC - LONDON_RANGE_END_HOUR_UTC) * 4;
/** Fewer bars than this in the window means the price feed had a real gap. */
const MIN_WINDOW_BARS = WINDOW_BARS - 3;

const side = (direction: "long" | "short") => (direction === "long" ? "BUY" : "SELL");
const readable = (result: string) => result.replace(/_/g, " ");

/** Pure. The message for one day's check-in; `problem` marks anything that needs a look. */
export function buildLondonCheckIn(pairs: PairCheckIn[], autopilot: AutopilotState): { title: string; body: string; problem: boolean } {
  let problem = false;
  const lines: string[] = [];

  if (autopilot.mode !== "live") lines.push(`⚠ Autopilot was in ${autopilot.mode.toUpperCase()} mode, so nothing could trade.`);
  if (autopilot.locked) lines.push("⚠ Autopilot was locked, so nothing could trade.");
  if (autopilot.halted) lines.push("Daily loss limit was reached, so new trades were paused (this protects your account).");
  if (lines.length > 0) problem = autopilot.mode !== "live" || autopilot.locked;

  for (const p of pairs) {
    if (p.windowBars < MIN_WINDOW_BARS || p.range.high === null) {
      problem = true;
      lines.push(`⚠ ${p.pair}: missing price data (${p.windowBars} of ${WINDOW_BARS} candles), so it may have missed a break.`);
    } else if (p.traded) {
      lines.push(`✓ ${p.pair}: traded ${side(p.traded.direction)}`);
    } else if (p.range.status === "broke_up" || p.range.status === "broke_down") {
      const direction = p.range.status === "broke_up" ? "UP" : "DOWN";
      if (p.attemptResult) {
        lines.push(`${p.pair}: broke ${direction}, not traded: ${p.attemptReason ?? readable(p.attemptResult)}`);
      } else {
        problem = true;
        lines.push(`⚠ ${p.pair}: broke ${direction}, but no trade attempt was recorded (the server may have restarted).`);
      }
    } else {
      lines.push(`${p.pair}: no break today`);
    }
  }

  const tradedCount = pairs.filter((p) => p.traded).length;
  const title = problem
    ? "⚠ London check-in: needs a look"
    : tradedCount > 0
      ? `London check-in: ${tradedCount} trade${tradedCount === 1 ? "" : "s"} placed`
      : "London check-in: no trades today, all normal";
  return { title, body: lines.join("\n"), problem };
}

const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

interface AttemptRecord {
  pair: string;
  source: string;
  result: string;
  at: number;
}

/** Today's London attempts: the in-memory trail plus the durable log, which survives the
 * restarts that wipe the trail (2026-11-11: three skipped breaks were reported as "no trade
 * attempt was recorded" after the day's deploys). */
async function todaysAttempts(now: number): Promise<AttemptRecord[]> {
  const memory = getAutoExecutionActivity().recentAttempts.map((a) => ({ pair: a.pair, source: a.source, result: a.result, at: a.at }));
  const db = getOptionalDb();
  if (!db) return memory;
  try {
    const rows = await db
      .select()
      .from(autoExecutionAttemptLog)
      .where(and(gte(autoExecutionAttemptLog.createdAt, new Date(`${utcDay(now)}T00:00:00Z`)), eq(autoExecutionAttemptLog.source, "london_breakout")));
    return [...memory, ...rows.map((r) => ({ pair: r.pair, source: r.source, result: r.result, at: r.createdAt.getTime() }))];
  } catch (error) {
    console.error("[londonCheckIn] reading the attempt log failed:", error);
    return memory;
  }
}

/** The recorded plain-words reason for today's skipped break on `pair`, if the autopilot stored one. */
function skipReasonFor(pair: Pair, range: LondonRange): string | null {
  if (range.breakoutAt === null || (range.status !== "broke_up" && range.status !== "broke_down")) return null;
  const id = breakoutSignalId("london_breakout", pair, range.status === "broke_up" ? "long" : "short", range.breakoutAt);
  return allBlockedOutcomes()[id]?.reason ?? null;
}

function pairCheckIn(pair: Pair, now: number, attempts: AttemptRecord[]): PairCheckIn {
  const candles: Candle[] = candleStore.get(pair, "15m");
  const day = utcDay(now);
  const windowBars = candles.filter((c) => {
    const hour = new Date(c.time).getUTCHours();
    return utcDay(c.time) === day && hour >= LONDON_RANGE_END_HOUR_UTC && hour < LONDON_TRADE_END_HOUR_UTC;
  }).length;
  const trade = positionStore
    .all()
    .find(
      (t) =>
        t.pair === pair &&
        t.signalId.startsWith(BREAKOUT_SIGNAL_ID_PREFIX) &&
        !t.signalId.startsWith(TOKYO_SIGNAL_ID_PREFIX) &&
        t.status === "filled" &&
        utcDay(t.attemptedAt) === day
    );
  const attempt = attempts.find((a) => a.pair === pair && a.source === "london_breakout" && a.result !== "filled" && utcDay(a.at) === day);
  const range = londonRange(candles, now);
  return {
    pair,
    range,
    windowBars,
    traded: trade ? { direction: trade.direction } : null,
    attemptResult: attempt?.result ?? null,
    attemptReason: attempt ? skipReasonFor(pair, range) : null,
  };
}

// "Sent today" survives a restart, so a redeploy can't send the day's check-in twice -- in the
// database, since Railway wipes the disk on every deploy (sentMarker.ts).
const STORE_FILE = process.env.LONDON_CHECK_IN_STORE_FILE ?? ".london-check-in-state.json";
const MARKER_ID = "london_check_in_last_day";

/** Weekdays, from 5 minutes after the window closes (so its last bar has closed) to the end of the UTC day. */
export function isCheckInTime(now: number): boolean {
  const date = new Date(now);
  const day = date.getUTCDay();
  const minutes = date.getUTCHours() * 60 + date.getUTCMinutes();
  return day >= 1 && day <= 5 && minutes >= LONDON_TRADE_END_HOUR_UTC * 60 + 5;
}

async function tick(): Promise<void> {
  const now = Date.now();
  if (!isCheckInTime(now)) return;
  const marker = await readSentMarker(MARKER_ID, STORE_FILE);
  if (marker === utcDay(now)) return;
  // First run with the database marker (deployed the evening of 2026-11-11, after that day's
  // check-in had already gone out): record today rather than send it again.
  if (marker === null) {
    await writeSentMarker(MARKER_ID, STORE_FILE, utcDay(now));
    return;
  }
  // Marked before sending: a failed send loses one check-in, never repeats it.
  await writeSentMarker(MARKER_ID, STORE_FILE, utcDay(now));
  const attempts = await todaysAttempts(now);
  const pairs = PAIRS.filter((pair) => !AUTO_EXECUTION_EXCLUDED_PAIRS.has(pair)).map((pair) => pairCheckIn(pair, now, attempts));
  const risk = riskState.peek(now);
  const { title, body } = buildLondonCheckIn(pairs, { mode: getEngineMode(), locked: isAutopilotLocked(), halted: risk?.haltedForToday ?? false });
  // The growth ladder's standing, only while the operator has it on (growthLadder.ts).
  const config = loadExecutionConfig("live");
  const ladderLine = config.growthLadderEnabled
    ? `
Growth ladder: ${growthLadder(tradeJournal.live(), config.riskPerTradePct, config.growthLadderMaxRiskPct).reason}`
    : "";
  await sendNotification({ category: "engine_health", title, body: body + ladderLine });
}

const POLL_INTERVAL_MS = 5 * 60_000;

const globalKey = Symbol.for("forex-ai.londonCheckIn");
type GlobalWithState = typeof globalThis & { [globalKey]?: { started: boolean } };
const g = globalThis as GlobalWithState;
const globalState = g[globalKey] ?? (g[globalKey] = { started: false });

export function startLondonCheckIn(): void {
  if (globalState.started) return;
  globalState.started = true;
  setInterval(() => {
    void tick().catch((error: unknown) => console.error("[londonCheckIn] failed (continuing):", error));
  }, POLL_INTERVAL_MS);
}
