import { describe, expect, it } from "vitest";
import { historicalLimiterStateForTests, limitedGetHistoricalCandles, MAX_CONCURRENT_HISTORICAL } from "../candleSource";

describe("limitedGetHistoricalCandles", () => {
  it("never runs more than MAX_CONCURRENT_HISTORICAL requests at once, and lets a high-priority request jump the queue", async () => {
    let current = 0;
    let peak = 0;
    const order: string[] = [];
    const account = {
      async getHistoricalCandles(symbol: string) {
        current++;
        peak = Math.max(peak, current);
        order.push(symbol);
        await new Promise((resolve) => setTimeout(resolve, 10));
        current--;
        return [];
      },
    };
    const calls: Promise<unknown>[] = [];
    for (let i = 0; i < 8; i++) calls.push(limitedGetHistoricalCandles(account, `seed${i}`, "1h", undefined, 1, "normal"));
    calls.push(limitedGetHistoricalCandles(account, "HIGH", "15m", undefined, 1, "high"));
    await Promise.all(calls);
    expect(peak).toBe(MAX_CONCURRENT_HISTORICAL);
    expect(order.indexOf("HIGH")).toBeLessThanOrEqual(MAX_CONCURRENT_HISTORICAL);
    expect(historicalLimiterStateForTests()).toEqual({ active: 0, queued: 0 });
  });

  it("releases its slot when a request fails, so one 504 can't starve the queue", async () => {
    const failing = {
      async getHistoricalCandles(): Promise<never> {
        throw new Error("504");
      },
    };
    for (let i = 0; i < MAX_CONCURRENT_HISTORICAL + 2; i++) {
      await expect(limitedGetHistoricalCandles(failing, "x", "1h")).rejects.toThrow("504");
    }
    expect(historicalLimiterStateForTests()).toEqual({ active: 0, queued: 0 });
  });
});
