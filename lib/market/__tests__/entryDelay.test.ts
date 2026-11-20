import { describe, expect, it } from "vitest";
import { entryDelaySeconds, entryDelayText } from "../entryDelay";

const CLOSE = Date.UTC(2026, 10, 20, 9, 15, 0);

describe("entryDelay", () => {
  it("counts whole seconds from the bar close to the fill", () => {
    expect(entryDelaySeconds(CLOSE, CLOSE + 14_400)).toBe(14);
    expect(entryDelaySeconds(CLOSE, CLOSE)).toBe(0);
  });

  it("is null without a bar time or when the fill is before the close", () => {
    expect(entryDelaySeconds(undefined, CLOSE)).toBeNull();
    expect(entryDelaySeconds(Number.NaN, CLOSE)).toBeNull();
    expect(entryDelaySeconds(CLOSE, CLOSE - 5_000)).toBeNull();
    expect(entryDelayText(undefined, CLOSE)).toBeNull();
  });

  it("words it in seconds under a minute and marks anything over a minute late", () => {
    expect(entryDelayText(CLOSE, CLOSE + 14_000)).toBe("entered 14s after the bar closed");
    expect(entryDelayText(CLOSE, CLOSE + 60_000)).toBe("entered 1m 00s after the bar closed");
    expect(entryDelayText(CLOSE, CLOSE + 125_000)).toBe("entered 2m 05s after the bar closed (late)");
  });
});
