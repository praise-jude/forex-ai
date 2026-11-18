import { describe, expect, it } from "vitest";
import { barToEvaluate, breakoutSignalId, lateBarToReport } from "../breakoutEngine";

describe("breakoutSignalId", () => {
  const day = Date.UTC(2026, 10, 10);
  it("gives a London trade one id per pair, direction and day", () => {
    const at915 = breakoutSignalId("london_breakout", "GBP/USD", "short", day + 9 * 3_600_000);
    expect(breakoutSignalId("london_breakout", "GBP/USD", "short", day + 9.5 * 3_600_000)).toBe(at915);
    expect(at915).toBe("breakout-london_breakout-GBPUSD-short-2026-11-10");
    expect(breakoutSignalId("london_breakout", "GBP/USD", "long", day + 9 * 3_600_000)).not.toBe(at915);
    expect(breakoutSignalId("london_breakout", "GBP/USD", "short", day + 33 * 3_600_000)).not.toBe(at915);
  });

  it("gives a 4h breakout one id per bar", () => {
    expect(breakoutSignalId("breakout_4h", "EUR/USD", "long", day)).not.toBe(breakoutSignalId("breakout_4h", "EUR/USD", "long", day + 4 * 3_600_000));
  });
});

const H4 = 4 * 60 * 60_000;
const LATE = 30 * 60_000;
const t0 = Date.UTC(2026, 10, 3, 8, 0);

describe("barToEvaluate", () => {
  it("picks the newest bar once it has closed", () => {
    expect(barToEvaluate([t0 - H4, t0], undefined, t0 + H4 + 60_000, H4, LATE)).toBe(t0);
  });

  it("ignores the still-forming bar and an already evaluated one", () => {
    expect(barToEvaluate([t0 - H4, t0], undefined, t0 + 60_000, H4, LATE)).toBe(t0 - H4);
    expect(barToEvaluate([t0 - H4, t0], t0, t0 + H4 + 60_000, H4, LATE)).toBeNull();
  });

  it("never trades a bar that closed longer ago than its lateness allowance", () => {
    expect(barToEvaluate([t0], undefined, t0 + H4 + 31 * 60_000, H4, LATE)).toBeNull();
    expect(barToEvaluate([t0], undefined, t0 + 15 * 60_000 + 6 * 60_000, 15 * 60_000, 5 * 60_000)).toBeNull();
  });
});

describe("lateBarToReport", () => {
  const M15 = 15 * 60_000;
  const LATE5 = 5 * 60_000;
  const WINDOW = 60 * 60_000;
  const bar = Date.UTC(2026, 10, 16, 9, 0);

  it("reports a closed, unevaluated bar that arrived later than the allowed lateness", () => {
    // closed at 09:15, now 09:30 -> 15 min late
    expect(lateBarToReport([bar], undefined, bar + M15 + 15 * 60_000, M15, LATE5, WINDOW)).toBe(bar);
  });

  it("does not report a bar the engine can still trade on time (that is barToEvaluate's job)", () => {
    expect(lateBarToReport([bar], undefined, bar + M15 + 2 * 60_000, M15, LATE5, WINDOW)).toBeNull();
  });

  it("does not report a bar that was already evaluated", () => {
    expect(lateBarToReport([bar], bar, bar + M15 + 15 * 60_000, M15, LATE5, WINDOW)).toBeNull();
  });

  it("ignores a bar older than the report window, e.g. history re-read after a restart", () => {
    expect(lateBarToReport([bar], undefined, bar + M15 + 3 * 60 * 60_000, M15, LATE5, WINDOW)).toBeNull();
  });

  it("ignores a bar that has not closed yet and an empty series", () => {
    expect(lateBarToReport([bar], undefined, bar + 60_000, M15, LATE5, WINDOW)).toBeNull();
    expect(lateBarToReport([], undefined, bar, M15, LATE5, WINDOW)).toBeNull();
  });
});

