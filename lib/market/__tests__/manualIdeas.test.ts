import { describe, expect, it } from "vitest";
import { selectManualIdeas } from "../manualIdeas";
import type { Pair, PredictionUpdate, SignalSource, Timeframe } from "../types";
import { buildSignal } from "./fixtures";

const dim = (total: number) => ({ total, tier: "watch" as const, reasons: [] });

function signalUpdate(pair: Pair, confidence: number, direction: "long" | "short", timeframe: Timeframe = "15m", source: SignalSource = "smc"): PredictionUpdate {
  return { pair, timeframe, source, time: 0, evaluation: { status: "signal", signal: buildSignal({ pair, confidence, direction, tier: "watch" }) } } as unknown as PredictionUpdate;
}

function nearMiss(pair: Pair, score: number, impliedDirection?: "long" | "short", timeframe: Timeframe = "15m"): PredictionUpdate {
  return {
    pair,
    timeframe,
    source: "smc",
    time: 0,
    evaluation: { status: "no_trade", reason: { code: "below_threshold", direction: dim(90), entry: dim(score), impliedDirection } },
  } as unknown as PredictionUpdate;
}

describe("selectManualIdeas", () => {
  it("keeps signals and near-misses between 60 and the autopilot floor, strongest first", () => {
    const ideas = selectManualIdeas(
      [
        signalUpdate("GBP/USD", 72, "short"),
        nearMiss("EUR/USD", 67, "long"),
        signalUpdate("XAU/USD", 78, "short"),
        nearMiss("USOIL", 60, "long"),
        nearMiss("USD/CAD", 59, "short"),
      ],
      75
    );
    expect(ideas.map((i) => [i.pair, i.direction, i.confidence, i.kind])).toEqual([
      ["GBP/USD", "short", 72, "signal"],
      ["EUR/USD", "long", 67, "near_miss"],
      ["USOIL", "long", 60, "near_miss"],
    ]);
  });

  it("skips near-misses with no recorded direction and non-SMC engines", () => {
    const ideas = selectManualIdeas([nearMiss("EUR/USD", 70), signalUpdate("GBP/USD", 72, "long", "15m", "mean_reversion")], 75);
    expect(ideas).toEqual([]);
  });

  it("keeps only the strongest idea per pair", () => {
    const ideas = selectManualIdeas([nearMiss("EUR/USD", 66, "long", "15m"), signalUpdate("EUR/USD", 73, "short", "1h")], 75);
    expect(ideas).toEqual([{ pair: "EUR/USD", timeframe: "1h", direction: "short", confidence: 73, kind: "signal" }]);
  });
});
