import { describe, expect, it } from "vitest";
import { barToEvaluate, breakoutSignalId } from "../breakoutEngine";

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
