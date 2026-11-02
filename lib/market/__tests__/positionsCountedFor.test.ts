import { describe, expect, it } from "vitest";
import { positionsCountedFor } from "../riskManager";

const trades = [
  { account: "live", signalId: "manual-a", brokerPositionId: "1" },
  { account: "live", signalId: "manual-b", brokerPositionId: "2" },
  { account: "live", signalId: "smc-signal", brokerPositionId: "3" },
  { account: "live", signalId: "trend-signal", brokerPositionId: "9" },
  { account: "demo", signalId: "smc-demo", brokerPositionId: "4" },
];

describe("positionsCountedFor", () => {
  it("counts only autopilot's own open positions for an autopilot signal", () => {
    expect(positionsCountedFor({ source: "smc" }, ["1", "2", "3"], trades, "live")).toBe(1);
  });

  it("ignores closed autopilot trades and other accounts", () => {
    expect(positionsCountedFor({ source: "trend_continuation" }, ["1", "4"], trades, "live")).toBe(0);
  });

  it("does not count a position opened outside the app, such as straight from MT5", () => {
    expect(positionsCountedFor({ source: "smc" }, ["77", "3"], trades, "live")).toBe(1);
  });

  it("counts every open position for a manual trade", () => {
    expect(positionsCountedFor({ source: "manual" }, ["1", "2", "3", "77"], trades, "live")).toBe(4);
  });
});
