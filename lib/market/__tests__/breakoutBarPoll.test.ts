import { describe, expect, it } from "vitest";
import { BAR_15M_MS, fastPollDue, FAST_POLL_FROM_MS, FAST_POLL_UNTIL_MS, inBreakoutWindow, lastClosedBarOpen } from "../breakoutBarPoll";

// Monday 2026-11-16
const at = (h: number, m: number, s = 0, day = 16) => Date.UTC(2026, 10, day, h, m, s);

describe("lastClosedBarOpen", () => {
  it("is the bar that closed at the most recent 15-minute boundary", () => {
    expect(lastClosedBarOpen(at(9, 15, 10))).toBe(at(9, 0));
    expect(lastClosedBarOpen(at(9, 29, 59))).toBe(at(9, 0));
    expect(lastClosedBarOpen(at(9, 30, 0))).toBe(at(9, 15));
  });
});

describe("inBreakoutWindow", () => {
  it("covers London 07:00-11:00 and Tokyo 00:00-04:00 UTC on weekdays, including each window's last close", () => {
    expect(inBreakoutWindow(at(7, 15))).toBe(true);
    expect(inBreakoutWindow(at(11, 0))).toBe(true);
    expect(inBreakoutWindow(at(0, 15))).toBe(true);
    expect(inBreakoutWindow(at(4, 0))).toBe(true);
  });

  it("is closed between the windows and all weekend", () => {
    expect(inBreakoutWindow(at(5, 30))).toBe(false);
    expect(inBreakoutWindow(at(13, 0))).toBe(false);
    expect(inBreakoutWindow(at(9, 15, 0, 14))).toBe(false); // Saturday
    expect(inBreakoutWindow(at(9, 15, 0, 15))).toBe(false); // Sunday
  });
});

describe("fastPollDue", () => {
  const justClosed = at(9, 0); // the bar that closes at 09:15
  const now = at(9, 15, 8);

  it("is due a few seconds after the close while the just-closed bar is still missing", () => {
    expect(fastPollDue(now, justClosed - BAR_15M_MS)).toBe(true);
    expect(fastPollDue(now, undefined)).toBe(true);
  });

  it("is not due once the just-closed bar is stored", () => {
    expect(fastPollDue(now, justClosed)).toBe(false);
  });

  it("waits for the broker just after the close, and gives up after about fifty seconds", () => {
    expect(fastPollDue(at(9, 15, 1), justClosed - BAR_15M_MS)).toBe(false);
    expect(fastPollDue(at(9, 15, 0, 16) + FAST_POLL_FROM_MS, justClosed - BAR_15M_MS)).toBe(true);
    expect(fastPollDue(at(9, 15, 0) + FAST_POLL_UNTIL_MS + 1000, justClosed - BAR_15M_MS)).toBe(false);
    expect(fastPollDue(at(9, 20), justClosed - BAR_15M_MS)).toBe(false);
  });

  it("is never due outside a breakout window", () => {
    expect(fastPollDue(at(13, 15, 8), at(13, 0) - BAR_15M_MS)).toBe(false);
  });
});
