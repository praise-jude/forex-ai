import { describe, expect, it } from "vitest";
import { isThinMarketHoliday } from "../thinHoliday";
import { arePricesFrozen } from "../connectionWatchdog";

describe("thin market holidays", () => {
  it("are Christmas Day and New Year's Day only", () => {
    expect(isThinMarketHoliday(Date.UTC(2026, 11, 25, 12))).toBe(true);
    expect(isThinMarketHoliday(Date.UTC(2027, 0, 1, 3))).toBe(true);
    expect(isThinMarketHoliday(Date.UTC(2026, 11, 24, 12))).toBe(false);
    expect(isThinMarketHoliday(Date.UTC(2026, 11, 26, 12))).toBe(false);
  });
  it("a quiet feed is not called frozen on a holiday, but still is on a normal day", () => {
    const quiet = () => 0;
    expect(arePricesFrozen(quiet, Date.UTC(2026, 11, 25, 12))).toBe(false);
    expect(arePricesFrozen(quiet, Date.UTC(2026, 11, 23, 12))).toBe(true);
  });
});
