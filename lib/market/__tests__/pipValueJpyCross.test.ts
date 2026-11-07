import { describe, expect, it } from "vitest";
import { pipValuePerLot } from "../pipValue";
import { priceStore } from "../priceStore";

describe("pipValuePerLot -- yen crosses", () => {
  it("converts AUD/JPY's yen pip value to dollars via AUD/JPY / AUD/USD", () => {
    priceStore.set({ pair: "AUD/JPY", bid: 99.99, ask: 100.01, time: Date.now() });
    priceStore.set({ pair: "AUD/USD", bid: 0.6499, ask: 0.6501, time: Date.now() });
    // 0.01 x 100,000 = 1,000 yen a pip per lot; USD/JPY = 100 / 0.65 = 153.85, so about $6.50.
    expect(pipValuePerLot("AUD/JPY", 100_000)).toBeCloseTo(6.5, 2);
  });
});
