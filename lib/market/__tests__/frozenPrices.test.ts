import { describe, expect, it } from "vitest";
import { arePricesFrozen, FROZEN_PRICE_MS } from "../connectionWatchdog";

// Wednesday 2026-11-04 10:30 UTC: London is open.
const now = Date.UTC(2026, 10, 4, 10, 30);

describe("arePricesFrozen", () => {
  it("is frozen when both majors have gone quiet while their market is open", () => {
    expect(arePricesFrozen(() => now - FROZEN_PRICE_MS - 1, now)).toBe(true);
  });

  it("is not frozen while either major still ticks", () => {
    expect(arePricesFrozen((pair) => (pair === "GBP/USD" ? now - 5_000 : now - 10 * 60_000), now)).toBe(false);
  });

  it("never fires at the weekend, when the market is closed", () => {
    const saturday = Date.UTC(2026, 10, 7, 12, 0);
    expect(arePricesFrozen(() => saturday - 60 * 60_000, saturday)).toBe(false);
  });

  it("doesn't call a pair frozen before it has had its first price", () => {
    expect(arePricesFrozen(() => undefined, now)).toBe(false);
  });
});
