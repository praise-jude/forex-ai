import { describe, expect, it } from "vitest";
import { chasedR, LATE_CHASE_LIMIT_R, londonVerdict, STALE_FEED_MS, type VerdictInput } from "../londonVerdict";
import type { LondonPlan } from "../londonRange";

const at = (h: number, m = 0) => Date.UTC(2026, 10, 16, h, m);

// A long break: range 1.3000-1.3100, the breaking bar closed at 1.3110 (tested risk 0.0110).
const plan = (entry: number): LondonPlan => ({ direction: "long", entry, stopLoss: 1.3, takeProfit: entry + 1.5 * (entry - 1.3) });

function input(overrides: Partial<VerdictInput> = {}): VerdictInput {
  return {
    now: at(9, 20),
    status: "broke_up",
    autopilotTook: false,
    plan: plan(1.311),
    testedEntry: 1.311,
    lastCandleAt: at(9, 15),
    sizingNote: null,
    minLot: null,
    ...overrides,
  };
}

describe("chasedR", () => {
  it("is 0 at the tested entry and grows as a long entry moves up", () => {
    expect(chasedR(plan(1.311), 1.311)).toBe(0);
    expect(chasedR(plan(1.3138), 1.311)).toBe(0.25);
  });

  it("counts a short entry that has moved DOWN past the tested entry", () => {
    const short: LondonPlan = { direction: "short", entry: 1.2962, stopLoss: 1.31, takeProfit: 1.27 };
    // tested entry 1.2990, risk 0.0110, price now 0.0028 lower -> 0.25 stop-widths worse
    expect(chasedR(short, 1.299)).toBe(0.25);
  });

  it("is negative when a late entry is actually better, and null with no tested risk", () => {
    expect(chasedR(plan(1.3), 1.311)).toBeLessThan(0);
    expect(chasedR({ ...plan(1.311), stopLoss: 1.311 }, 1.311)).toBeNull();
  });
});

describe("londonVerdict", () => {
  it("tells the trader to take a fresh, on-time, right-sized break", () => {
    const v = londonVerdict(input());
    expect(v.kind).toBe("take");
    expect(v.chasedR).toBe(0);
  });

  it("says do nothing when the autopilot already took the break", () => {
    expect(londonVerdict(input({ autopilotTook: true })).kind).toBe("autopilot");
  });

  it("waits while the range is forming or has not broken yet, and says why there is no trade after the window", () => {
    expect(londonVerdict(input({ status: "building", plan: null })).kind).toBe("wait");
    expect(londonVerdict(input({ status: "waiting", plan: null })).kind).toBe("wait");
    expect(londonVerdict(input({ status: "closed", plan: null, now: at(11, 30) })).kind).toBe("none");
  });

  it("skips a break once the 11:00 UTC window is over", () => {
    expect(londonVerdict(input({ now: at(11, 10) })).kind).toBe("late");
  });

  it("warns instead of advising when the price feed is stale", () => {
    const v = londonVerdict(input({ now: at(9, 50), lastCandleAt: at(9, 50) - STALE_FEED_MS - 60_000 }));
    expect(v.kind).toBe("stale");
  });

  it("skips when price has run past the late-entry limit, and still takes it just inside the limit", () => {
    const farEntry = 1.311 + (LATE_CHASE_LIMIT_R + 0.05) * 0.011;
    const near = 1.311 + (LATE_CHASE_LIMIT_R - 0.05) * 0.011;
    expect(londonVerdict(input({ plan: plan(farEntry) })).kind).toBe("late");
    expect(londonVerdict(input({ plan: plan(near) })).kind).toBe("take");
  });

  it("skips when price is back inside the range (no plan)", () => {
    expect(londonVerdict(input({ plan: null })).kind).toBe("late");
  });

  it("flags a trade that does not fit the account, with the minimum-lot risk", () => {
    const v = londonVerdict(input({ sizingNote: "minimum lot 0.01 would risk $5.20, above the 2% cap ($4.10)", minLot: { lots: 0.01, riskPct: 2.5 } }));
    expect(v.kind).toBe("too_big");
    expect(v.detail).toContain("2.5%");
  });

  it("puts 'chasing' ahead of 'too big' so the stronger reason to skip shows first", () => {
    const v = londonVerdict(input({ plan: plan(1.33), sizingNote: "too big", minLot: { lots: 0.01, riskPct: 3 } }));
    expect(v.kind).toBe("late");
  });
});
