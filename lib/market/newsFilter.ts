import { parseFullCalendar, type CalendarEvent } from "../calendar/calendarModel";

// The calendar archive writes to the database, which browser code must never import (this file is reachable from client
// components). bootstrap.ts, which only runs on the server, registers the writer here.
let calendarArchiver: ((events: CalendarEvent[]) => Promise<void>) | null = null;
export function setCalendarArchiver(fn: (events: CalendarEvent[]) => Promise<void>): void {
  calendarArchiver = fn;
}
import { newsPauseFor } from "./newsPause";
import type { Pair } from "./types";

const REFRESH_INTERVAL_MS = 20 * 60 * 1000; // 20 min -- calendar entries don't need second-by-second freshness
// The LIVE news_blackout gate reads a free, keyless weekly calendar feed (the Forex
// Factory data published by faireconomy.media) since 2026-09-25, when the operator's paid
// FMP plan ended and FMP started answering 402 "endpoint not available under your current
// subscription" -- which silently turned the blackout off (an unavailable feed never
// blocks a trade, see checkNews). History of this source: TickAtlas (paid) -> FMP (paid,
// 2026-09-23) -> this free feed. Verified live against the real feed before building on
// it: a JSON array of { title, country (a currency code, e.g. "GBP"), date (ISO with UTC
// offset), impact ("High"/"Medium"/"Low"/"Holiday"), forecast, previous }.
// Caveats, stated rather than hidden: it's an unofficial free feed with no SLA or stated
// terms; it only covers the current week (next week's file is published late in the week
// and 404s until then -- an expected state, not a failure); and it can rate-limit
// aggressive polling, which is why the refresh interval above is 20 min.
const FREE_CALENDAR_THIS_WEEK_URL = "https://nfs.faireconomy.media/ff_calendar_thisweek.json";
const FREE_CALENDAR_NEXT_WEEK_URL = "https://nfs.faireconomy.media/ff_calendar_nextweek.json";
const FREE_CALENDAR_HEADERS = { "User-Agent": "Mozilla/5.0" };
// How long a previously-fetched calendar keeps being trusted after the latest refresh
// FAILS. A failed feed fails OPEN (no news protection at all -- "unavailable" never blocks
// a trade), so a brief outage or rate-limit blip must not throw away good data; a week's
// calendar barely changes hour to hour. Past this, honestly report "unavailable" instead.
const STALE_CACHE_TRUST_MS = 6 * 60 * 60 * 1000;
// FMP's economic calendar (financialmodelingprep.com) is now used ONLY by backtesting's
// historical replay (see fetchHistoricalEconomicEvents below), which needs a real
// from/to date range the free feed can't give. Needs a paid FMP plan; without one the
// backtester degrades to its long-standing "every bar reads clear" default.
const FMP_CALENDAR_URL = "https://financialmodelingprep.com/stable/economic-calendar";
// FMP's own documented per-request window cap -- fetchHistoricalEconomicEvents
// paginates across this in slices rather than assuming one call covers an arbitrary
// requested range (a full backtest lookback can be up to 180 days, see
// backtest/constants.ts's MAX_LOOKBACK_DAYS).
const FMP_MAX_RANGE_DAYS = 90;
// A high-impact release inside this window before/around the signal's own candle time
// is enough to hold off -- not a hard science, a conservative default matching the
// "if in doubt, don't trade into a headline" spirit of the user's original request.
const NEWS_WINDOW_MINUTES = 30;

// The currencies this app actually trades (see PAIRS in ./types.ts). checkNews()'s
// pair-leg matching (KNOWN_CURRENCIES, below) is derived from this same list rather
// than hand-duplicated, so the two can never silently drift apart again -- a currency
// returned by FMP but not recognized as a pair leg (or vice versa) would otherwise be a
// quiet "always reports clear" gap for that currency.
const TRACKED_CURRENCIES = ["USD", "EUR", "GBP", "JPY", "AUD", "CAD", "CHF", "NZD"] as const;
const KNOWN_CURRENCIES = new Set<string>(TRACKED_CURRENCIES);

export interface EconomicEvent {
  currency: string;
  event: string;
  impact: "high" | "medium" | "low";
  timeMs: number;
}

export type NewsStatus =
  | { status: "clear" }
  | { status: "high_impact_soon"; event: string; currency: string; minutesUntil: number }
  | { status: "unavailable" };

interface CacheState {
  events: EconomicEvent[];
  /** null until the first fetch attempt resolves (success or failure) -- distinguishes
   * "haven't tried yet" from "tried and it's genuinely empty/unreachable". */
  lastFetchOk: boolean | null;
  /** When the events above were last fetched successfully -- see STALE_CACHE_TRUST_MS. */
  lastSuccessAt?: number | null;
  started: boolean;
}

const globalKey = Symbol.for("forex-ai.newsFilterCache");
type GlobalWithCache = typeof globalThis & { [globalKey]?: CacheState };
const g = globalThis as GlobalWithCache;
const state: CacheState = g[globalKey] ?? (g[globalKey] = { events: [], lastFetchOk: null, lastSuccessAt: null, started: false });

function currenciesForPair(pair: Pair): string[] {
  return pair.split("/").filter((leg) => KNOWN_CURRENCIES.has(leg));
}

/**
 * Parses FMP's /stable/economic-calendar response (confirmed via a live call before
 * building this) -- each entry's own
 * `impact` field ("Low"/"Medium"/"High", capitalized) is normalized to this app's own
 * lowercase EconomicEvent.impact convention, and only "High" entries are kept (this app
 * never gates on medium/low impact -- see checkNews's own news_blackout only ever
 * firing on a genuinely detected HIGH-impact event). `date` is a plain
 * "YYYY-MM-DD HH:mm:ss" string with no timezone suffix -- confirmed UTC by cross-
 * checking real US releases in the response (e.g. Personal Income/Core PCE/GDP all
 * landing at "12:30:00", which is 8:30am US Eastern in July/EDT -- the well-known real
 * release time for those series), not guessed.
 */
export function parseFmpCalendar(json: unknown): EconomicEvent[] {
  if (!Array.isArray(json)) return [];

  const events: EconomicEvent[] = [];
  for (const item of json) {
    if (typeof item !== "object" || item === null) continue;
    const entry = item as Record<string, unknown>;
    if (typeof entry.impact !== "string" || entry.impact.toLowerCase() !== "high") continue;
    const currency = typeof entry.currency === "string" ? entry.currency : null;
    const eventName = typeof entry.event === "string" ? entry.event : null;
    const timeMs = typeof entry.date === "string" ? Date.parse(`${entry.date.replace(" ", "T")}Z`) : NaN;
    if (!currency || !eventName || Number.isNaN(timeMs)) continue;

    events.push({ currency, event: eventName, impact: "high", timeMs });
  }
  return events;
}

/**
 * Parses the free weekly calendar feed (see FREE_CALENDAR_THIS_WEEK_URL's comment for the
 * verified shape) -- same defensive posture as the other parsers here: only "High" impact
 * entries are kept (Medium/Low/Holiday are dropped, this app never gates on them), a
 * malformed entry is skipped rather than guessed at, and an unexpected top-level shape
 * returns an empty array instead of throwing. `country` in this feed is already a
 * currency code (e.g. "GBP"); `date` is ISO 8601 WITH a UTC offset, so Date.parse yields
 * the true UTC instant with no timezone assumption.
 */
export function parseFreeCalendar(json: unknown): EconomicEvent[] {
  if (!Array.isArray(json)) return [];

  const events: EconomicEvent[] = [];
  for (const item of json) {
    if (typeof item !== "object" || item === null) continue;
    const entry = item as Record<string, unknown>;
    if (typeof entry.impact !== "string" || entry.impact.toLowerCase() !== "high") continue;
    const currency = typeof entry.country === "string" ? entry.country : null;
    const eventName = typeof entry.title === "string" ? entry.title : null;
    const timeMs = typeof entry.date === "string" ? Date.parse(entry.date) : NaN;
    if (!currency || !eventName || Number.isNaN(timeMs)) continue;

    events.push({ currency, event: eventName, impact: "high", timeMs });
  }
  return events;
}

function formatDateOnly(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * Fetches every high-impact economic event FMP has on record between `from` and `to`,
 * paginating in FMP_MAX_RANGE_DAYS-sized slices -- used only by the backtester (see
 * backtest/backtestRunner.ts), which needs one fixed historical record for the whole
 * backtest window rather than repeatedly hitting checkNews's own live, continuously-
 * refreshed cache. Returns
 * whatever it could fetch rather than throwing on a single failed page -- same "one
 * blip shouldn't cost the whole run" posture as historyLoader.ts's own retry logic,
 * just degrading to a smaller (never fabricated) event set instead of retrying.
 */
export async function fetchHistoricalEconomicEvents(from: Date, to: Date): Promise<EconomicEvent[]> {
  const apiKey = process.env.FMP_API_KEY;
  if (!apiKey) return [];

  const events: EconomicEvent[] = [];
  let windowStart = from;
  while (windowStart.getTime() < to.getTime()) {
    const windowEnd = new Date(Math.min(windowStart.getTime() + FMP_MAX_RANGE_DAYS * 24 * 60 * 60 * 1000, to.getTime()));
    const url = `${FMP_CALENDAR_URL}?from=${formatDateOnly(windowStart)}&to=${formatDateOnly(windowEnd)}&apikey=${apiKey}`;
    try {
      const response = await fetch(url);
      if (!response.ok) {
        console.error(`[newsFilter] FMP historical calendar request failed (${response.status}) for ${formatDateOnly(windowStart)}..${formatDateOnly(windowEnd)}`);
      } else {
        events.push(...parseFmpCalendar(await response.json()));
      }
    } catch (error) {
      console.error(`[newsFilter] FMP historical calendar request failed for ${formatDateOnly(windowStart)}..${formatDateOnly(windowEnd)}:`, error);
    }
    windowStart = new Date(windowEnd.getTime() + 24 * 60 * 60 * 1000);
  }
  return events;
}

/** Debug snapshot for /api/health, same "presence/health, never a secret value"
 * convention as newsFilterStatus below -- same FMP_API_KEY as the live cache now (see
 * this file's own top-of-file note on dropping TickAtlas), kept as its own status
 * anyway since it answers a different question (the backtester's ability to fetch a
 * historical range on demand, not the live cache's own populated/stale state). */
export function historicalNewsFilterStatus(): { configured: boolean } {
  return { configured: Boolean(process.env.FMP_API_KEY) };
}

/** Shared window/currency-matching logic between the live cache read (checkNews) and
 * the historical replay read (checkHistoricalNews) -- both need the exact same "is a
 * high-impact release for one of this pair's currencies within NEWS_WINDOW_MINUTES of
 * atTimeMs" answer, just from a different events source. */
function matchNews(events: EconomicEvent[], pair: Pair, atTimeMs: number): NewsStatus {
  const currencies = currenciesForPair(pair);
  const windowMs = NEWS_WINDOW_MINUTES * 60_000;

  for (const event of events) {
    if (!currencies.includes(event.currency)) continue;
    const diff = event.timeMs - atTimeMs;
    if (diff >= -windowMs && diff <= windowMs) {
      return { status: "high_impact_soon", event: event.event, currency: event.currency, minutesUntil: Math.round(diff / 60_000) };
    }
  }
  return { status: "clear" };
}

/**
 * Historical-replay counterpart to checkNews -- takes an explicit, pre-fetched events
 * array (see fetchHistoricalEconomicEvents, fetched once for the whole backtest window)
 * instead of reading the live FMP cache. Same window/currency-matching logic as
 * checkNews itself (see matchNews) -- unlike checkNews, this never reports
 * "unavailable": an empty/missing events array (no FMP_API_KEY configured, or a
 * genuinely quiet stretch) is indistinguishable from "checked and found nothing", both
 * honestly resolve to "clear" here, since there's no live-cache-population state to be
 * uncertain about the way checkNews has.
 */
export function checkHistoricalNews(events: EconomicEvent[], pair: Pair, atTimeMs: number): NewsStatus {
  return matchNews(events, pair, atTimeMs);
}

async function refreshOnce(): Promise<void> {
  try {
    const thisWeek = await fetch(FREE_CALENDAR_THIS_WEEK_URL, { headers: FREE_CALENDAR_HEADERS });
    if (!thisWeek.ok) {
      console.error(`[newsFilter] free calendar request failed (${thisWeek.status})`);
      state.lastFetchOk = false;
      return;
    }
    const thisWeekJson: unknown = await thisWeek.json();
    const events = parseFreeCalendar(thisWeekJson);
    const archive = parseFullCalendar(thisWeekJson);

    // Next week's file only exists late in the week -- a 404 (or any failure) before then
    // is the normal state, never a reason to fail the refresh or discard this week's data.
    try {
      const nextWeek = await fetch(FREE_CALENDAR_NEXT_WEEK_URL, { headers: FREE_CALENDAR_HEADERS });
      if (nextWeek.ok) {
        const nextWeekJson: unknown = await nextWeek.json();
        events.push(...parseFreeCalendar(nextWeekJson));
        archive.push(...parseFullCalendar(nextWeekJson));
      }
    } catch {
      /* optional -- see above */
    }
    // Our own calendar archive (lib/calendar): every event, all impacts, kept and merged. Fire-and-forget with
    // its own catch, so it can never slow or break the news gate above.
    if (calendarArchiver) void calendarArchiver(archive).catch((error) => console.error("[calendar] archive failed:", error));

    state.events = events;
    state.lastFetchOk = true;
    state.lastSuccessAt = Date.now();
  } catch (error) {
    console.error("[newsFilter] free calendar request failed:", error);
    state.lastFetchOk = false;
  }
}

/** True while the cache can be trusted: the latest refresh worked, OR it failed but a
 * recent success (within STALE_CACHE_TRUST_MS) is still good -- see that constant. */
function cacheUsable(now: number): boolean {
  if (state.lastFetchOk === true) return true;
  return state.lastSuccessAt != null && now - state.lastSuccessAt < STALE_CACHE_TRUST_MS;
}

/** Called once from bootstrap.ts, mirroring connectionWatcher.ts's own
 * fetch-then-interval pattern. Never awaited by evaluateSignal -- checkNews() below
 * always reads the already-populated cache synchronously. */
export function startNewsFilter(): void {
  if (state.started) return;
  state.started = true;
  void refreshOnce();
  setInterval(() => void refreshOnce(), REFRESH_INTERVAL_MS);
}

/**
 * Synchronous read of the cache -- never makes a network call itself. "unavailable"
 * whenever the cache hasn't been successfully populated recently (network failure that
 * outlasted STALE_CACHE_TRUST_MS, or simply not started) -- never reports "clear" as a guess.
 */
export function checkNews(pair: Pair, atTimeMs: number): NewsStatus {
  // Surprises first: a pause must hold even when the calendar feed itself is down.
  const pause = newsPauseFor(pair, Date.now());
  if (pause) return { status: "high_impact_soon", event: pause.reason, currency: pair.split("/")[0], minutesUntil: 0 };

  if (!cacheUsable(Date.now())) return { status: "unavailable" };

  const currencies = currenciesForPair(pair);
  const windowMs = NEWS_WINDOW_MINUTES * 60_000;

  for (const event of state.events) {
    if (!currencies.includes(event.currency)) continue;
    const diff = event.timeMs - atTimeMs;
    if (diff >= -windowMs && diff <= windowMs) {
      return { status: "high_impact_soon", event: event.event, currency: event.currency, minutesUntil: Math.round(diff / 60_000) };
    }
  }
  return { status: "clear" };
}

/** High-impact events between two times, soonest first; empty if the calendar isn't usable. */
export function upcomingHighImpactEvents(fromMs: number, toMs: number): EconomicEvent[] {
  if (!cacheUsable(Date.now())) return [];
  return state.events.filter((e) => e.timeMs >= fromMs && e.timeMs <= toMs).sort((a, b) => a.timeMs - b.timeMs);
}

/** False once the calendar can no longer be trusted -- blackouts then silently stop, so
 * marketNews.ts's watchdog warns the operator (this is how 2026-09-25's outage stayed hidden). */
export function isCalendarUsable(): boolean {
  return cacheUsable(Date.now());
}

/** Used by tests to reset cache state between cases. */
export function resetNewsFilterForTests(): void {
  state.events = [];
  state.lastFetchOk = null;
  state.lastSuccessAt = null;
  state.started = false;
}

/** Used by tests to seed the cache directly, bypassing the network fetch --
 * checkNews()'s window/currency-matching logic is what's under test, not feed
 * connectivity itself. `lastSuccessAt` defaults to "just now" for a successful seed, and
 * can be set explicitly to exercise the stale-cache trust window. */
export function setNewsFilterStateForTests(events: EconomicEvent[], lastFetchOk: boolean, lastSuccessAt?: number | null): void {
  state.events = events;
  state.lastFetchOk = lastFetchOk;
  state.lastSuccessAt = lastSuccessAt !== undefined ? lastSuccessAt : lastFetchOk ? Date.now() : null;
}

/** Debug snapshot for /api/health -- reports presence/health, never a secret value
 * itself (same convention as getConnectionStatus in metaApiConnection.ts). */
export function newsFilterStatus(): { configured: boolean; lastFetchOk: boolean | null; eventCount: number } {
  return {
    configured: true, // keyless free feed -- nothing to configure (see FREE_CALENDAR_THIS_WEEK_URL)
    lastFetchOk: state.lastFetchOk,
    eventCount: state.events.length,
  };
}
