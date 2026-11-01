import { afterEach, describe, expect, it } from "vitest";
import { getBeginnerTools, isBeginnerTool, parseBeginnerTools, setBeginnerTool } from "../beginnerTools";

describe("beginner tool switches", () => {
  afterEach(() => {
    for (const tool of ["marketSigns", "tradeLight", "tradeCheck", "habits", "stopWarnings", "words"] as const) setBeginnerTool(tool, true);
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
