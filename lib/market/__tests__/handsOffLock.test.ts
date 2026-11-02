import { describe, expect, it } from "vitest";
import { UNLOCK_WAIT_MS, handsOffStatus, isHandsOffDays, parseHandsOffState, startedLock } from "../handsOffLock";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 10, 2, 18, 0);
const off = { lockedUntil: null, unlockRequestedAt: null };

describe("hands-off lock", () => {
  it("locks for the chosen days, then ends by itself", () => {
    const state = startedLock(off, 7, NOW);
    expect(handsOffStatus(state, NOW).locked).toBe(true);
    expect(handsOffStatus(state, NOW + 7 * DAY - 1).locked).toBe(true);
    expect(handsOffStatus(state, NOW + 7 * DAY)).toEqual({ locked: false, lockedUntil: null, unlockAt: null });
  });

  it("an early unlock only takes effect after the full wait", () => {
    const state = { ...startedLock(off, 30, NOW), unlockRequestedAt: NOW + DAY };
    expect(handsOffStatus(state, NOW + DAY + UNLOCK_WAIT_MS - 1)).toMatchObject({ locked: true, unlockAt: NOW + DAY + UNLOCK_WAIT_MS });
    expect(handsOffStatus(state, NOW + DAY + UNLOCK_WAIT_MS).locked).toBe(false);
  });

  it("a new lock can only lengthen a running one, and cancels a pending unlock", () => {
    const thirty = startedLock(off, 30, NOW);
    const asked = { ...thirty, unlockRequestedAt: NOW + DAY / 2 };
    const again = startedLock(asked, 7, NOW + DAY);
    expect(again.lockedUntil).toBe(thirty.lockedUntil);
    expect(again.unlockRequestedAt).toBeNull();
  });

  it("only accepts whole days from 1 to 90", () => {
    expect([1, 7, 90].every((d) => isHandsOffDays(d))).toBe(true);
    expect([0, 91, 2.5, "7"].some((d) => isHandsOffDays(d))).toBe(false);
  });

  it("restores a saved lock and reads a bad row as unlocked", () => {
    expect(parseHandsOffState(JSON.stringify({ lockedUntil: NOW, unlockRequestedAt: null }))).toEqual({ lockedUntil: NOW, unlockRequestedAt: null });
    expect(parseHandsOffState("nope")).toEqual(off);
  });
});
