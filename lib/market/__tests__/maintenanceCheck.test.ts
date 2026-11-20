import { describe, expect, it } from "vitest";
import { historyItem, marketDataItem, sectionHealth, type CheckItem } from "../maintenanceCheck";

describe("marketDataItem", () => {
  // Sunday 2026-11-01: US clocks are back, so the week reopens at 22:00 UTC.
  const beforeOpen = Date.UTC(2026, 10, 1, 21, 55);
  const justOpened = Date.UTC(2026, 10, 1, 22, 20);
  const midweek = Date.UTC(2026, 10, 3, 12, 0);

  it("does not call a closed market broken, and offers no repair", () => {
    const result = marketDataItem("EUR/USD", "15m", true, beforeOpen);
    expect(result.status).toBe("not_configured");
    expect(result.detail).toContain("Market closed");
    expect(result.repair).toBeUndefined();
  });

  it("gives the first bars after the reopen time to close", () => {
    const result = marketDataItem("EUR/USD", "15m", true, justOpened);
    expect(result.status).toBe("not_configured");
    expect(result.detail).toContain("just reopened");
    expect(marketDataItem("EUR/USD", "1h", true, justOpened).status).toBe("not_configured");
  });

  it("flags stale data the 2x-bar allowance after the reopen", () => {
    const result = marketDataItem("EUR/USD", "15m", true, Date.UTC(2026, 10, 1, 22, 31));
    expect(result.status).toBe("fail");
    expect(result.repair).toEqual({ type: "refresh_market_data", pair: "EUR/USD", timeframe: "15m" });
  });

  it("still fails stale data while the market is open", () => {
    expect(marketDataItem("EUR/USD", "1h", true, midweek).status).toBe("fail");
  });

  it("passes fresh data whether the market is open or closed", () => {
    expect(marketDataItem("EUR/USD", "15m", false, midweek).status).toBe("pass");
    expect(marketDataItem("EUR/USD", "15m", false, beforeOpen).status).toBe("pass");
  });
});

function item(status: CheckItem["status"]): CheckItem {
  return { label: "x", status, detail: "" };
}

describe("sectionHealth", () => {
  it("is 100 for an empty section -- nothing to check is not the same as something failing", () => {
    expect(sectionHealth([])).toBe(100);
  });

  it("is 100 when every item passes", () => {
    expect(sectionHealth([item("pass"), item("pass"), item("pass")])).toBe(100);
  });

  it("is 0 when every item fails", () => {
    expect(sectionHealth([item("fail"), item("fail")])).toBe(0);
  });

  it("counts not_configured as full credit -- a deliberately-off optional feature isn't a technical failure", () => {
    expect(sectionHealth([item("pass"), item("not_configured")])).toBe(100);
  });

  it("counts warning as half credit, distinct from both pass and fail", () => {
    expect(sectionHealth([item("pass"), item("warning")])).toBe(75);
    expect(sectionHealth([item("warning"), item("fail")])).toBe(25);
  });

  it("a real mixed section lands proportionally, not rounded to an extreme", () => {
    expect(sectionHealth([item("pass"), item("pass"), item("pass"), item("fail")])).toBe(75);
  });
});

describe("historyItem", () => {
  it("passes with no missing candles, and treats a single missing one as harmless", () => {
    expect(historyItem("GBP/USD", 0).status).toBe("pass");
    const one = historyItem("GBP/USD", 1);
    expect(one.status).toBe("pass");
    expect(one.repair).toBeUndefined();
  });

  it("warns and offers a Backfill repair once two or more candles are missing", () => {
    const item = historyItem("EUR/USD", 5);
    expect(item.status).toBe("warning");
    expect(item.label).toBe("EUR/USD 15m history");
    expect(item.detail).toContain("5 candles missing");
    expect(item.repair).toEqual({ type: "backfill_candles", pair: "EUR/USD", timeframe: "15m" });
  });
});
