import { describe, expect, it } from "vitest";
import { classifyOrderError, findOpenedByOrder, waitFor } from "../orderRetry";
import type { OpenPosition } from "../types";

const order = { pair: "GBP/USD", direction: "short", lots: 0.5, stopLoss: 1.3, takeProfit: 1.28 } as const;
const pos = (over: Partial<OpenPosition> = {}): OpenPosition =>
  ({ id: "p1", pair: "GBP/USD", direction: "short", lots: 0.5, openPrice: 1.29, currentPrice: 1.29, stopLoss: 1.3, takeProfit: 1.28, profit: 0, ...over }) as OpenPosition;

describe("classifyOrderError", () => {
  it("treats a missing connection as never sent", () => {
    expect(classifyOrderError("no active MetaApi connection (live)")).toBe("no_connection");
    expect(classifyOrderError("Socket does not have mapped wrapper")).toBe("no_connection");
  });
  it("treats lost replies as ambiguous", () => {
    expect(classifyOrderError("not connected to broker")).toBe("lost_reply");
    expect(classifyOrderError("Error: xhr post error")).toBe("lost_reply");
    expect(classifyOrderError("request timed out")).toBe("lost_reply");
  });
  it("never retries a definitive broker rejection", () => {
    expect(classifyOrderError("Invalid stops")).toBe("definitive");
    expect(classifyOrderError("Not enough money")).toBe("definitive");
  });
});

describe("findOpenedByOrder", () => {
  it("finds the new position matching the order", () => {
    expect(findOpenedByOrder(order, [pos()], new Set())?.id).toBe("p1");
  });
  it("ignores positions that were already open before the attempt", () => {
    expect(findOpenedByOrder(order, [pos()], new Set(["p1"]))).toBeUndefined();
  });
  it("ignores a different pair, direction or size", () => {
    expect(findOpenedByOrder(order, [pos({ pair: "EUR/USD" }), pos({ direction: "long" }), pos({ lots: 1 })], new Set())).toBeUndefined();
  });
});

describe("waitFor", () => {
  it("returns as soon as a value appears", async () => {
    let n = 0;
    expect(await waitFor(() => (++n >= 2 ? "ok" : undefined), 1000, 5)).toBe("ok");
  });
  it("gives up after the timeout", async () => {
    expect(await waitFor(() => undefined, 20, 5)).toBeUndefined();
  });
});
