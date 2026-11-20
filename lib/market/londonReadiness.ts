import { candleStore } from "./candleStore";
import { getEngineMode, type EngineMode } from "./engineMode";
import { isAutopilotLocked } from "./autopilotLock";
import { loadExecutionConfig } from "./executionConfig";
import { londonRange } from "./londonRange";
import { backfillCandleGaps, getAccountInformation, getConnectionStatus, getSymbolSpecification } from "./metaApiConnection";
import { computeLotSize } from "./positionSizing";
import { sendNotification } from "./pushNotifier";
import { riskState } from "./riskState";
import { readSentMarker, writeSentMarker } from "./sentMarker";
import { LONDON_RANGE_END_HOUR_UTC } from "./strategies/candidates";
import { AUTO_EXECUTION_EXCLUDED_PAIRS, PAIRS, type Pair, type Signal } from "./types";

/**
 * The pre-London readiness check (operator request 2026-11-18): at 06:45 UTC on weekdays, fifteen
 * minutes before the breakout window opens, says whether the autopilot can actually trade it --
 * broker connected, autopilot on, every pair's overnight range complete and its price feed fresh,
 * and whether a break would fit the account. The losses it targets were all found only AFTER the
 * window (a connection down at 09:15, a pair whose candles never arrived). Reports only: never
 * trades, never changes a setting. A problem found at 06:45 gets one re-check at 06:57.
 */

/** 15m bars that should exist for the 00:00-06:59 range by 06:45 is 27; the engine itself needs 20 of 28. */
export const ASIAN_BARS_MIN_READY = 22;
/** 15m bars that exist for the 00:00-06:59 range once 06:30's bar has closed. Fewer means a hole. */
export const ASIAN_BARS_EXPECTED = 27;
/** At 06:45 the newest candle should be the 06:30 bar or newer; older than this means the feed stopped. */
export const FEED_MAX_AGE_MS = 30 * 60_000;

export type ReadinessStage = "first" | "recheck";

export type PairSizing = { kind: "ok"; lots: number } | { kind: "skip"; reason: string } | { kind: "unknown" };

export interface ReadinessPair {
  pair: Pair;
  /** 15m bars received today inside the 00:00-06:59 UTC range. */
  asianBars: number;
  lastCandleAt: number | null;
  /** Whether a break of the range as it stands would fit the account. */
  sizing: PairSizing;
}

/** A pair whose overnight candles the readiness check filled in itself before reporting. */
export interface Repaired {
  pair: Pair;
  before: number;
  after: number;
}

export interface ReadinessInput {
  connection: string;
  mode: EngineMode;
  locked: boolean;
  halted: boolean;
  equity: number | null;
  pairs: ReadinessPair[];
  /** Pairs the check repaired itself first (backfilled missing overnight candles). */
  repaired?: Repaired[];
}

const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Pure. The pairs worth a backfill: a hole in the overnight range, or no candles at all. A stuck feed
 * (old candles) is left to the periodic refresh, since a backfill fetches the same recent window. */
export function pairsNeedingBackfill(pairs: ReadinessPair[]): Pair[] {
  return pairs.filter((p) => p.asianBars < ASIAN_BARS_EXPECTED).map((p) => p.pair);
}

/** Pure. Which message is due at `now`: weekdays 06:45-06:56 UTC the first, 06:57-06:59 the re-check. */
export function readinessStage(now: number): ReadinessStage | null {
  const date = new Date(now);
  const weekday = date.getUTCDay();
  if (weekday < 1 || weekday > 5) return null;
  const minutes = date.getUTCHours() * 60 + date.getUTCMinutes();
  const start = LONDON_RANGE_END_HOUR_UTC * 60 - 15;
  if (minutes >= start && minutes < start + 12) return "first";
  if (minutes >= start + 12 && minutes < start + 15) return "recheck";
  return null;
}

/** Pure. The message and whether anything needs the operator's action ("problem"); a break that
 * would be skipped for size is a heads-up, not a problem -- it is protection working. */
export function buildReadiness(input: ReadinessInput, now: number, stage: ReadinessStage): { title: string; body: string; problem: boolean } {
  const problems: string[] = [];
  const headsUp: string[] = [];
  const okPairs: string[] = [];

  if (input.connection !== "live") problems.push(`Broker connection is "${input.connection}", not live, so no trade can be placed.`);
  if (input.mode !== "live") problems.push(`Autopilot is in ${input.mode.toUpperCase()} mode, so nothing will trade.`);
  if (input.locked) problems.push("Autopilot is locked, so nothing will trade.");
  if (input.equity === null) problems.push("Account balance can't be read yet.");
  if (input.halted) headsUp.push("Daily loss limit was reached, so new trades are paused until you resume.");

  for (const p of input.pairs) {
    const stale = p.lastCandleAt === null || now - p.lastCandleAt > FEED_MAX_AGE_MS;
    if (stale) {
      problems.push(`${p.pair}: price feed looks stuck (no recent candles), so it could miss a break.`);
      continue;
    }
    if (p.asianBars < ASIAN_BARS_MIN_READY) {
      problems.push(`${p.pair}: overnight range has only ${p.asianBars} of 27 candles, so the break may not be detected.`);
      continue;
    }
    if (p.sizing.kind === "skip") {
      headsUp.push(`${p.pair}: ready, but a break would be skipped for size (${p.sizing.reason}).`);
      continue;
    }
    okPairs.push(p.pair);
  }

  const problem = problems.length > 0;
  const lines: string[] = [];
  if (problem) lines.push(...problems.map((line) => `⚠ ${line}`));
  if (okPairs.length > 0) lines.push(`✓ Ready: ${okPairs.join(", ")}`);
  for (const r of input.repaired ?? []) {
    lines.push(`🔧 Auto-repaired ${r.pair}: filled ${r.after - r.before} missing candle${r.after - r.before === 1 ? "" : "s"} (${r.before} -> ${r.after} of ${ASIAN_BARS_EXPECTED}).`);
  }
  lines.push(...headsUp);
  lines.push(problem ? "The window opens at 07:00 UTC. Fix this now, or take any break by hand." : "The window opens at 07:00 UTC.");

  const title = problem
    ? stage === "recheck"
      ? "⚠ London re-check: still needs a look"
      : "⚠ London opens in 15 min: needs a look"
    : stage === "recheck"
      ? "London re-check: all clear now"
      : headsUp.length > 0
        ? "London opens in 15 min: ready (see notes)"
        : "London opens in 15 min: all ready";
  return { title, body: lines.join("\n"), problem };
}

function readinessPair(pair: Pair, now: number, equity: number | null): ReadinessPair {
  const candles = candleStore.get(pair, "15m");
  const day = utcDay(now);
  const asianBars = candles.filter((c) => utcDay(c.time) === day && new Date(c.time).getUTCHours() < LONDON_RANGE_END_HOUR_UTC).length;
  const range = londonRange(candles, now);
  const spec = getSymbolSpecification(pair, "live");
  let sizing: PairSizing = { kind: "unknown" };
  // The break's stop distance is about the range's width (entry just past one edge, stop on the other).
  if (equity !== null && spec && range.high !== null && range.low !== null && range.high > range.low) {
    const config = loadExecutionConfig("live");
    const sized = computeLotSize({ pair, entry: range.high, stopLoss: range.low } as Signal, equity, config.riskPerTradePct, spec, undefined, false, config.autopilotMinLotMaxRiskPct);
    sizing = "skipped" in sized ? { kind: "skip", reason: sized.reason } : { kind: "ok", lots: sized.lots };
  }
  return { pair, asianBars, lastCandleAt: candles[candles.length - 1]?.time ?? null, sizing };
}

// Marker values: "<day>:ok" or "<day>:problem" after the first message, "<day>:done" after the re-check.
// Kept in the database (sentMarker.ts) so a redeploy inside the window can't send it twice.
const STORE_FILE = process.env.LONDON_READINESS_STORE_FILE ?? ".london-readiness-state.json";
const MARKER_ID = "london_readiness_last_day";

async function tick(): Promise<void> {
  const now = Date.now();
  const stage = readinessStage(now);
  if (stage === null) return;
  const marker = await readSentMarker(MARKER_ID, STORE_FILE);
  const day = utcDay(now);
  if (stage === "first" && marker !== null && marker.startsWith(day)) return;
  if (stage === "recheck" && marker !== `${day}:problem`) return;

  const equity = getAccountInformation("live")?.equity ?? null;
  const livePairs = PAIRS.filter((pair) => !AUTO_EXECUTION_EXCLUDED_PAIRS.has(pair));
  const connection = getConnectionStatus("live").status;
  let pairs = livePairs.map((pair) => readinessPair(pair, now, equity));
  // Self-repair before reporting: fill any hole in a pair's overnight candles (a disconnect or a
  // rate-limit storm leaves one, and the London range can't be built around it). Only while the broker
  // connection is live -- there is nothing to fetch from otherwise. Adds candles only; never trades.
  const repaired: Repaired[] = [];
  if (connection === "live") {
    for (const pair of pairsNeedingBackfill(pairs)) {
      const before = pairs.find((p) => p.pair === pair)?.asianBars ?? 0;
      const result = await backfillCandleGaps(pair, "15m", 120);
      if (!result.ok || result.filled === 0) continue;
      const refreshed = readinessPair(pair, now, equity);
      pairs = pairs.map((p) => (p.pair === pair ? refreshed : p));
      repaired.push({ pair, before, after: refreshed.asianBars });
    }
  }
  const risk = riskState.peek(now);
  const result = buildReadiness(
    { connection, mode: getEngineMode(), locked: isAutopilotLocked(), halted: risk?.haltedForToday ?? false, equity, pairs, repaired },
    now,
    stage
  );
  // Marked before sending: a failed send loses one message, never repeats it.
  await writeSentMarker(MARKER_ID, STORE_FILE, `${day}:${stage === "recheck" ? "done" : result.problem ? "problem" : "ok"}`);
  await sendNotification({ category: "engine_health", title: result.title, body: result.body });
}

const POLL_INTERVAL_MS = 60_000;

const globalKey = Symbol.for("forex-ai.londonReadiness");
type GlobalWithState = typeof globalThis & { [globalKey]?: { started: boolean } };
const g = globalThis as GlobalWithState;
const globalState = g[globalKey] ?? (g[globalKey] = { started: false });

export function startLondonReadiness(): void {
  if (globalState.started) return;
  globalState.started = true;
  setInterval(() => {
    void tick().catch((error: unknown) => console.error("[londonReadiness] failed (continuing):", error));
  }, POLL_INTERVAL_MS);
}
