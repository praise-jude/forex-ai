import { describe, expect, it } from "vitest";
import { londonPlan, londonRange } from "../londonRange";
import type { Candle } from "../types";

const MIN = 60_000;
const day = Date.UTC(2026, 10, 5);
const c = (time: number, high: number, low: number, close: number): Candle => ({ time, open: close, high, low, close, tickVolume: 1 });
const asian = Array.from({ length: 28 }, (_, i) => c(day + i * 15 * MIN, 1.102, 1.1, 1.101));

describe("londonRange", () => {
  it("is still building before 07:00 UTC", () => {
    expect(londonRange(asian.slice(0, 10), day + 3 * 60 * MIN).status).toBe("building");
  });

  it("waits inside the range, then reports the first break and its time", () => {
    expect(londonRange(asian, day + 7 * 60 * MIN + 30 * MIN)).toMatchObject({ status: "waiting", high: 1.102, low: 1.1 });
    const breakBar = c(day + 7 * 60 * MIN, 1.1031, 1.1015, 1.103);
    expect(londonRange([...asian, breakBar], day + 7 * 60 * MIN + 20 * MIN)).toMatchObject({ status: "broke_up", breakoutAt: breakBar.time });
  });

  it("is closed after 11:00 UTC with no break", () => {
    expect(londonRange(asian, day + 12 * 60 * MIN).status).toBe("closed");
  });
});

describe("londonPlan", () => {
  it("stops at the far side and targets 1.5x from the current price", () => {
    const plan = londonPlan({ status: "broke_up", high: 1.102, low: 1.1, breakoutAt: 0 }, 1.103)!;
    expect(plan.direction).toBe("long");
    expect(plan.stopLoss).toBe(1.1);
    expect(plan.takeProfit).toBeCloseTo(1.1075, 10);
  });

  it("offers nothing once price is back inside the range", () => {
    expect(londonPlan({ status: "broke_up", high: 1.102, low: 1.1, breakoutAt: 0 }, 1.101)).toBeNull();
  });
});

describe("londonPlan with the wider stop", () => {
  const up = { status: "broke_up" as const, high: 1.102, low: 1.1, breakoutAt: 0 };
  const down = { status: "broke_down" as const, high: 1.102, low: 1.1, breakoutAt: 0 };

  it("is exactly the plain plan for a multiple of 1", () => {
    expect(londonPlan(up, 1.103, 1)).toEqual(londonPlan(up, 1.103));
    expect(londonPlan(down, 1.099, 1)).toEqual(londonPlan(down, 1.099));
  });

  it("puts a long's stop 1.5x as far below the price and the target 1.5x that far above", () => {
    const plan = londonPlan(up, 1.103, 1.5)!;
    const risk = (1.103 - 1.1) * 1.5;
    expect(plan.stopLoss).toBeCloseTo(1.103 - risk, 10);
    expect(plan.takeProfit).toBeCloseTo(1.103 + 1.5 * risk, 10);
  });

  it("mirrors it for a short", () => {
    const plan = londonPlan(down, 1.099, 1.5)!;
    const risk = (1.102 - 1.099) * 1.5;
    expect(plan.stopLoss).toBeCloseTo(1.099 + risk, 10);
    expect(plan.takeProfit).toBeCloseTo(1.099 - 1.5 * risk, 10);
  });

  it("still gives no plan once price is back inside the range", () => {
    expect(londonPlan(up, 1.101, 1.5)).toBeNull();
  });
});
