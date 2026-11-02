import { afterEach, describe, expect, it } from "vitest";
import {
  getBeginnerTools,
  getManualTradesPerDay,
  isBeginnerTool,
  isManualTradesPerDay,
  parseBeginnerTools,
  parseManualTradesPerDay,
  setBeginnerTool,
  setManualTradesPerDay,
} from "../beginnerTools";

describe("beginner tool switches", () => {
  afterEach(() => {
    for (const tool of ["marketSigns", "tradeLight", "tradeCheck", "habits", "stopWarnings", "words"] as const) setBeginnerTool(tool, true);
    setManualTradesPerDay(10);
  });

  it("holds the operator's daily manual trade plan, 1 to 20", () => {
    expect(getManualTradesPerDay()).toBe(10);
    setManualTradesPerDay(4);
    expect(getManualTradesPerDay()).toBe(4);
    expect([0, 21, 2.5, "5"].some((value) => isManualTradesPerDay(value))).toBe(false);
    expect(isManualTradesPerDay(1) && isManualTradesPerDay(20)).toBe(true);
  });

  it("restores a saved plan, and falls back to 10 on a bad row", () => {
    expect(parseManualTradesPerDay("6")).toBe(6);
    expect(parseManualTradesPerDay("99")).toBe(10);
    expect(parseManualTradesPerDay("not a number")).toBe(10);
  });

  it("starts with everything on, and each switch moves alone", () => {
    expect(getBeginnerTools()).toEqual({ marketSigns: true, tradeLight: true, tradeCheck: true, habits: true, stopWarnings: true, words: true });
    setBeginnerTool("words", false);
    expect(getBeginnerTools()).toEqual({ marketSigns: true, tradeLight: true, tradeCheck: true, habits: true, stopWarnings: true, words: false });
  });

  it("restores saved choices and keeps anything missing or unreadable on", () => {
    expect(parseBeginnerTools('{"habits":false}')).toEqual({ marketSigns: true, tradeLight: true, tradeCheck: true, habits: false, stopWarnings: true, words: true });
    expect(parseBeginnerTools("not json")).toEqual({ marketSigns: true, tradeLight: true, tradeCheck: true, habits: true, stopWarnings: true, words: true });
  });

  it("only accepts real tool names", () => {
    expect(isBeginnerTool("words")).toBe(true);
    expect(isBeginnerTool("killSwitch")).toBe(false);
  });
});
