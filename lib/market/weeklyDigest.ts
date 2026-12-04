import fs from "node:fs";
import { tradeJournal } from "./tradeJournal";
import { buildWeeklyReportCard } from "./weeklyReportCard";
import { buildLondonScorecard, edgeFadingAlert, londonScorecardText } from "./londonScorecard";
import { sendNotification } from "./pushNotifier";
import { readSentMarker, writeSentMarker } from "./sentMarker";

// Runtime state, not source -- survives a restart so a redeploy right at the weekly
// boundary can't cause a duplicate (or missed) digest. Same on-disk-JSON-file
// convention as deviceStore.ts/.device-tokens.json.
const STORE_FILE = process.env.WEEKLY_DIGEST_STORE_FILE ?? ".weekly-digest-state.json";

interface DigestState {
  lastSentWeekKey: string | null;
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
    // the whole server over a runtime-state file, same philosophy as deviceStore.ts.
    return { lastSentWeekKey: null };
  }
}

function writeState(state: DigestState): void {
  fs.writeFileSync(STORE_FILE, JSON.stringify(state, null, 2));
}

/** Standard ISO 8601 week key (e.g. "2026-W33") -- weeks run Monday-Sunday. Used purely
 * as a "have we already sent this week's digest" comparison key, not for display. */
export function isoWeekKey(date: Date): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7; // Mon=1..Sun=7 (getUTCDay's Sun=0 remapped to 7)
  d.setUTCDate(d.getUTCDate() + 4 - dayNum); // Thursday of this ISO week -- determines the ISO year
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNum = Math.ceil(((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNum).padStart(2, "0")}`;
}

const WEEKLY_ANCHOR_HOUR_UTC = 8;

/** True any time from Monday 08:00 UTC through the end of Sunday -- i.e. "this ISO
 * week's anchor has passed", checked against an hourly poll rather than trying to fire
 * a `setInterval` timed to exactly 7 days (which wouldn't survive a redeploy cleanly). */
export function isPastWeeklyAnchor(date: Date): boolean {
  const day = date.getUTCDay(); // Sun=0, Mon=1, ... Sat=6
  if (day !== 1) return true; // any day other than Monday is necessarily past that week's Monday anchor
  return date.getUTCHours() >= WEEKLY_ANCHOR_HOUR_UTC;
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function buildDigestMessage(now: number): { title: string; body: string } {
  const cutoff = now - SEVEN_DAYS_MS;
  // Plain-English report card (see weeklyReportCard.ts) -- by pair, engine, session and
  // score, with "what to do" advice once a group has enough trades to mean something.
  const report = buildWeeklyReportCard(tradeJournal.live().filter((e) => e.closedAt >= cutoff));
  // The London breakout's live scorecard against its honest backtest (londonScorecard.ts) leads.
  return { title: report.title, body: `${londonScorecardText(buildLondonScorecard(tradeJournal.live(), now))}

${report.body}` };
}

// Also kept in the database (sentMarker.ts): Railway wipes the disk on every deploy, so the
// file alone would re-send the week's digest after each restart.
const MARKER_ID = "weekly_digest_last_week";

async function tick(): Promise<void> {
  const now = new Date();
  const weekKey = isoWeekKey(now);
  const marker = await readSentMarker(MARKER_ID, `${STORE_FILE}.marker`);
  if (readState().lastSentWeekKey === weekKey || marker === weekKey) return;
  if (!isPastWeeklyAnchor(now)) return;
  // First run with the database marker (deployed mid-week 2026-11-11): this week's digest
  // already went out on Monday, so just record it rather than send it again.
  if (marker === null && now.getUTCDay() !== 1) {
    await writeSentMarker(MARKER_ID, `${STORE_FILE}.marker`, weekKey);
    return;
  }

  // Marked before sending: a failed send loses one digest, never repeats it.
  writeState({ lastSentWeekKey: weekKey });
  await writeSentMarker(MARKER_ID, `${STORE_FILE}.marker`, weekKey);
  const { title, body } = buildDigestMessage(now.getTime());
  await sendNotification({ category: "weekly_digest", title, body });
  // A separate, louder message only when the live results have slipped below the backtest.
  const alert = edgeFadingAlert(buildLondonScorecard(tradeJournal.live(), now.getTime()));
  if (alert) await sendNotification({ category: "weekly_digest", title: alert.title, body: alert.body });
}

// Checked hourly, not weekly -- a coarse timer compared against a persisted week key is
// far more restart/redeploy-safe than timing a literal 7-day setInterval, same reasoning
// documented on positionManager.ts's own poll interval.
const POLL_INTERVAL_MS = 60 * 60 * 1000;

const globalKey = Symbol.for("forex-ai.weeklyDigest");
type GlobalWithState = typeof globalThis & { [globalKey]?: { started: boolean } };
const g = globalThis as GlobalWithState;
const globalState = g[globalKey] ?? (g[globalKey] = { started: false });

export function startWeeklyDigest(): void {
  if (globalState.started) return;
  globalState.started = true;

  void tick();
  setInterval(() => {
    void tick();
  }, POLL_INTERVAL_MS);
}
