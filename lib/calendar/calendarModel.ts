/**
 * Our own economic-calendar record. The trading filter (newsFilter.ts) only needs high-impact times; this keeps
 * EVERY event the weekly feed publishes, with forecast and previous, and merges each refresh into a growing
 * history so the app builds its own archive instead of renting one. Pure: no database, no network.
 */

export type CalendarImpact = "high" | "medium" | "low" | "holiday";

export interface CalendarEvent {
  /** currency|title|time, stable across refreshes so a re-fetch updates rather than duplicates. */
  id: string;
  currency: string;
  title: string;
  impact: CalendarImpact;
  timeMs: number;
  forecast: string | null;
  previous: string | null;
}

const IMPACTS: Record<string, CalendarImpact> = { high: "high", medium: "medium", low: "low", holiday: "holiday" };

export function eventId(currency: string, title: string, timeMs: number): string {
  return `${currency}|${title}|${timeMs}`;
}

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);

/** Parses the weekly feed (array of { title, country, date, impact, forecast, previous }). Bad entries are skipped. */
export function parseFullCalendar(json: unknown): CalendarEvent[] {
  if (!Array.isArray(json)) return [];
  const out: CalendarEvent[] = [];
  for (const item of json) {
    if (typeof item !== "object" || item === null) continue;
    const e = item as Record<string, unknown>;
    const currency = text(e.country);
    const title = text(e.title);
    const impact = typeof e.impact === "string" ? IMPACTS[e.impact.toLowerCase()] : undefined;
    const timeMs = typeof e.date === "string" ? Date.parse(e.date) : NaN;
    if (!currency || !title || !impact || Number.isNaN(timeMs)) continue;
    out.push({ id: eventId(currency, title, timeMs), currency, title, impact, timeMs, forecast: text(e.forecast), previous: text(e.previous) });
  }
  return out;
}

/** Month bucket a stored row covers, e.g. "2026-12" (UTC). */
export function monthKey(timeMs: number): string {
  return new Date(timeMs).toISOString().slice(0, 7);
}

/** Every month key from `fromMs` to `toMs` inclusive. */
export function monthKeysBetween(fromMs: number, toMs: number): string[] {
  const keys: string[] = [];
  const d = new Date(Date.UTC(new Date(fromMs).getUTCFullYear(), new Date(fromMs).getUTCMonth(), 1));
  while (d.getTime() <= toMs && keys.length < 60) {
    keys.push(d.toISOString().slice(0, 7));
    d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return keys;
}

/** Merges new events over old by id (newest data wins), sorted by time. */
export function mergeEvents(existing: CalendarEvent[], incoming: CalendarEvent[]): CalendarEvent[] {
  const byId = new Map<string, CalendarEvent>();
  for (const e of existing) byId.set(e.id, e);
  for (const e of incoming) byId.set(e.id, e);
  return [...byId.values()].sort((a, b) => a.timeMs - b.timeMs || a.id.localeCompare(b.id));
}

export interface CalendarFilter {
  fromMs?: number;
  toMs?: number;
  currency?: string;
  impact?: CalendarImpact;
}

export function filterEvents(events: CalendarEvent[], f: CalendarFilter): CalendarEvent[] {
  return events.filter(
    (e) =>
      (f.fromMs === undefined || e.timeMs >= f.fromMs) &&
      (f.toMs === undefined || e.timeMs <= f.toMs) &&
      (f.currency === undefined || e.currency === f.currency) &&
      (f.impact === undefined || e.impact === f.impact)
  );
}

/** Parses a stored month row; anything unreadable is an empty month rather than an error. */
export function parseStoredMonth(raw: string | undefined | null): CalendarEvent[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? (v as CalendarEvent[]).filter((e) => e && typeof e.id === "string" && typeof e.timeMs === "number") : [];
  } catch {
    return [];
  }
}
