import fs from "node:fs";
import { getAutoExecutionActivity } from "./autoExecutionActivity";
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
        lines.push(`${p.pair}: broke ${direction}, not traded: ${readable(p.attemptResult)}`);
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

function pairCheckIn(pair: Pair, now: number): PairCheckIn {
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
  const attempt = getAutoExecutionActivity().recentAttempts.find(
    (a) => a.pair === pair && a.source === "london_breakout" && a.result !== "filled" && utcDay(a.at) === day
  );
  return {
    pair,
    range: londonRange(candles, now),
    windowBars,
    traded: trade ? { direction: trade.direction } : null,
    attemptResult: attempt?.result ?? null,
  };
}

// Runtime state, not source: survives a restart so a redeploy can't send the day's
// check-in twice. Same on-disk-JSON convention as weeklyDigest.ts.
const STORE_FILE = process.env.LONDON_CHECK_IN_STORE_FILE ?? ".london-check-in-state.json";

function lastSentDay(): string | null {
  try {
    return (JSON.parse(fs.readFileSync(/* turbopackIgnore: true */ STORE_FILE, "utf-8")) as { lastSentDay: string | null }).lastSentDay;
  } catch {
    return null;
  }
}

/** Weekdays, from 5 minutes after the window closes (so its last bar has closed) to the end of the UTC day. */
export function isCheckInTime(now: number): boolean {
  const date = new Date(now);
  const day = date.getUTCDay();
  const minutes = date.getUTCHours() * 60 + date.getUTCMinutes();
  return day >= 1 && day <= 5 && minutes >= LONDON_TRADE_END_HOUR_UTC * 60 + 5;
}

async function tick(): Promise<void> {
  const now = Date.now();
  if (!isCheckInTime(now) || lastSentDay() === utcDay(now)) return;
  const pairs = PAIRS.filter((pair) => !AUTO_EXECUTION_EXCLUDED_PAIRS.has(pair)).map((pair) => pairCheckIn(pair, now));
  const risk = riskState.peek(now);
  const { title, body } = buildLondonCheckIn(pairs, { mode: getEngineMode(), locked: isAutopilotLocked(), halted: risk?.haltedForToday ?? false });
  await sendNotification({ category: "engine_health", title, body });
  fs.writeFileSync(STORE_FILE, JSON.stringify({ lastSentDay: utcDay(now) }));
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
