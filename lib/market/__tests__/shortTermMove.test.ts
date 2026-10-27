import { describe, expect, it } from "vitest";
import { lastHourMove } from "../shortTermMove";
import type { Candle } from "../types";

const bars = (closes: number[]): Candle[] => closes.map((close, i) => ({ time: i * 900_000, open: close, high: close, low: close, close, tickVolume: 1 }));

describe("lastHourMove", () => {
  it("compares the latest close with the close four 15m bars earlier", () => {
    const move = lastHourMove(bars([3990, 3996, 4000, 4005, 4010, 4016]));
    expect(move?.direction).toBe("rising");
    expect(move?.pct).toBeCloseTo(((4016 - 3996) / 3996) * 100, 6);
  });

  it("reports falling, and flat for a tiny move", () => {
    expect(lastHourMove(bars([1.335, 1.334, 1.333, 1.332, 1.331]))?.direction).toBe("falling");
    expect(lastHourMove(bars([1.3, 1.3001, 1.3, 1.3002, 1.3003]))?.direction).toBe("flat");
  });

  it("returns null without an hour of history", () => {
    expect(lastHourMove(bars([1, 2, 3, 4]))).toBeNull();
  });
});
