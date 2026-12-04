import { describe, expect, it } from "vitest";
import { filterEvents, mergeEvents, monthKey, monthKeysBetween, parseFullCalendar, parseStoredMonth } from "../calendarModel";

const feed = [
  { title: "CPI y/y", country: "USD", date: "2026-12-10T13:30:00+00:00", impact: "High", forecast: "3.1%", previous: "3.2%" },
  { title: "Bank Holiday", country: "GBP", date: "2026-12-25T00:00:00+00:00", impact: "Holiday", forecast: "", previous: "" },
  { title: "No date", country: "EUR", impact: "High" },
  "junk",
];

describe("parseFullCalendar", () => {
  it("keeps every impact with forecast and previous, skipping bad entries", () => {
    const events = parseFullCalendar(feed);
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ currency: "USD", impact: "high", forecast: "3.1%", previous: "3.2%", timeMs: Date.UTC(2026, 11, 10, 13, 30) });
    expect(events[1]).toMatchObject({ impact: "holiday", forecast: null });
  });
  it("returns nothing for a non-array", () => expect(parseFullCalendar({})).toEqual([]));
});

describe("mergeEvents", () => {
  it("updates by id instead of duplicating, newest data wins, sorted by time", () => {
    const old = parseFullCalendar(feed);
    const updated = parseFullCalendar([{ ...(feed[0] as object), forecast: "3.0%" }]);
    const merged = mergeEvents(old, updated);
    expect(merged).toHaveLength(2);
    expect(merged[0].forecast).toBe("3.0%");
  });
});

describe("months and filters", () => {
  it("buckets by UTC month", () => {
    expect(monthKey(Date.UTC(2026, 11, 31, 23, 0))).toBe("2026-12");
    expect(monthKeysBetween(Date.UTC(2026, 10, 20), Date.UTC(2027, 0, 5))).toEqual(["2026-11", "2026-12", "2027-01"]);
  });
  it("filters by time, currency and impact", () => {
    const events = parseFullCalendar(feed);
    expect(filterEvents(events, { currency: "USD" })).toHaveLength(1);
    expect(filterEvents(events, { impact: "holiday" })).toHaveLength(1);
    expect(filterEvents(events, { toMs: Date.UTC(2026, 11, 11) })).toHaveLength(1);
  });
  it("treats an unreadable stored month as empty", () => {
    expect(parseStoredMonth("not json")).toEqual([]);
    expect(parseStoredMonth(undefined)).toEqual([]);
  });
});
