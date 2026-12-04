import { inArray } from "drizzle-orm";
import { getOptionalDb } from "../db/optionalClient";
import { engineModeState } from "../db/tradingSchema";
import { filterEvents, mergeEvents, monthKey, monthKeysBetween, parseStoredMonth, type CalendarEvent, type CalendarFilter } from "./calendarModel";

/** One JSON row per month ("calendar:2026-12") in engine_mode_state, the same no-migration store the customer records use. */
const rowId = (month: string) => `calendar:${month}`;

/** Merges freshly fetched events into the stored months. Never throws: the trading engine must not depend on this. */
export async function recordCalendarEvents(events: CalendarEvent[]): Promise<void> {
  const db = getOptionalDb();
  if (!db || events.length === 0) return;
  const byMonth = new Map<string, CalendarEvent[]>();
  for (const e of events) byMonth.set(monthKey(e.timeMs), [...(byMonth.get(monthKey(e.timeMs)) ?? []), e]);
  const existing = await db.select().from(engineModeState).where(inArray(engineModeState.id, [...byMonth.keys()].map(rowId)));
  const stored = new Map(existing.map((r) => [r.id, parseStoredMonth(r.mode)]));
  for (const [month, incoming] of byMonth) {
    const merged = mergeEvents(stored.get(rowId(month)) ?? [], incoming);
    const row = { id: rowId(month), mode: JSON.stringify(merged), updatedAt: new Date() };
    await db.insert(engineModeState).values(row).onConflictDoUpdate({ target: engineModeState.id, set: row });
  }
}

/** Events in [fromMs, toMs] (at most about 60 months), filtered. Empty when there is no database. */
export async function loadCalendarEvents(filter: CalendarFilter & { fromMs: number; toMs: number }): Promise<CalendarEvent[]> {
  const db = getOptionalDb();
  if (!db) return [];
  const rows = await db.select().from(engineModeState).where(inArray(engineModeState.id, monthKeysBetween(filter.fromMs, filter.toMs).map(rowId)));
  return filterEvents(rows.flatMap((r) => parseStoredMonth(r.mode)), filter).sort((a, b) => a.timeMs - b.timeMs);
}
