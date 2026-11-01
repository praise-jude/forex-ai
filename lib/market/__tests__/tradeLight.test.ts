import { describe, expect, it } from "vitest";
import { assessSetupValidity } from "../positionRiskNarration";
import { tradeLight } from "../tradeLight";
import type { SignalEvaluation } from "../types";

const aligned = { level: "aligned" as const, reason: "Aligned." };
const noTrade = { status: "no_trade", reason: { code: "no_setup" } } as unknown as SignalEvaluation;

describe("tradeLight", () => {
  it("is green while the market backs the trade, with or without a setup read", () => {
    expect(tradeLight({ ...aligned, setup: null }).state).toBe("good");
    expect(tradeLight({ ...aligned, setup: { status: "holding", reason: "Holding." } }).state).toBe("good");
  });

  it("says STOP when the whole market has turned against the trade", () => {
    const light = tradeLight({ level: "warning", reason: "Market turned.", setup: null });
    expect(light).toMatchObject({ state: "stop", label: "🛑 STOP: BAD TRADE" });
    expect(light.detail).toContain("Market turned.");
  });

  it("says STOP when a real opposite signal has qualified", () => {
    const setup = assessSetupValidity(noTrade, true);
    expect(setup.opposingSignal).toBe(true);
    expect(tradeLight({ ...aligned, setup }).state).toBe("stop");
  });

  it("never says STOP just because the entry setup stopped qualifying", () => {
    const setup = assessSetupValidity(noTrade, false);
    expect(setup.status).toBe("invalidated");
    expect(tradeLight({ ...aligned, setup }).state).toBe("watch");
  });

  it("says WATCH for an early warning", () => {
    expect(tradeLight({ level: "caution", reason: "Daily turned.", setup: null })).toMatchObject({ state: "watch", detail: "Daily turned." });
    expect(tradeLight({ ...aligned, setup: { status: "weakened", reason: "Weaker." } })).toMatchObject({ state: "watch", detail: "Weaker." });
  });
});
