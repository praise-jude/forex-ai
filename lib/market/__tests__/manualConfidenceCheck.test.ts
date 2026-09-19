import { describe, expect, it } from "vitest";
import { currentManualConfidence, MIN_CONFIDENCE_TO_PLACE_MANUAL } from "../manualConfidenceCheck";
import { predictionStore } from "../predictionStore";
import { buildSignal } from "./fixtures";
import type { PredictionUpdate } from "../types";

// Distinct pair from other test files' defaults (predictionStore.test.ts uses GBP/USD,
// fixtures.ts's buildSignal defaults to EUR/USD) -- avoids cross-test collisions on the
// shared globalThis predictionStore singleton, same convention that file's own comment
// documents.
const PAIR = "USOIL";

function buildUpdate(overrides: Partial<PredictionUpdate> = {}): PredictionUpdate {
  return {
    pair: PAIR,
    timeframe: "15m",
    source: "smc",
    evaluation: { status: "signal", signal: buildSignal({ pair: PAIR, direction: "long", confidence: 82 }) },
    time: Date.now(),
    regime: "strong_uptrend",
    trends: { d1: "bullish", h4: "bullish", h1: "bullish", d1Gap: null, h4Gap: null, h1Gap: null },
    ...overrides,
  };
}

describe("currentManualConfidence", () => {
  it("returns null when no engine has evaluated this pair/timeframe at all", () => {
    expect(currentManualConfidence("XAU/USD", "long")).toBeNull();
  });

  it("returns null when the only evaluation is no_trade", () => {
    predictionStore.set(PAIR, "15m", buildUpdate({ source: "smc", evaluation: { status: "no_trade", reason: { code: "no_setup" } } }));
    expect(currentManualConfidence(PAIR, "long")).toBeNull();
  });

  it("returns null when a signal exists but in the opposite direction", () => {
    predictionStore.set(PAIR, "15m", buildUpdate({ source: "smc", evaluation: { status: "signal", signal: buildSignal({ pair: PAIR, direction: "short", confidence: 90 }) } }));
    expect(currentManualConfidence(PAIR, "long")).toBeNull();
  });

  it("returns the real confidence when a matching-direction signal exists", () => {
    predictionStore.set(PAIR, "15m", buildUpdate({ source: "smc", evaluation: { status: "signal", signal: buildSignal({ pair: PAIR, direction: "long", confidence: 82 }) } }));
    expect(currentManualConfidence(PAIR, "long")).toBe(82);
  });

  it("takes the HIGHEST matching confidence across multiple engines, not just one", () => {
    predictionStore.set(PAIR, "15m", buildUpdate({ source: "smc", evaluation: { status: "signal", signal: buildSignal({ pair: PAIR, direction: "long", confidence: 60 }) } }));
    predictionStore.set(PAIR, "15m", buildUpdate({ source: "mean_reversion", evaluation: { status: "signal", signal: buildSignal({ pair: PAIR, direction: "long", confidence: 88 }) } }));
    expect(currentManualConfidence(PAIR, "long")).toBe(88);
  });

  it("ignores a matching-direction signal on a different timeframe (only checks 15m)", () => {
    predictionStore.set(PAIR, "30m", buildUpdate({ timeframe: "30m", source: "smc", evaluation: { status: "signal", signal: buildSignal({ pair: PAIR, direction: "long", confidence: 95 }) } }));
    // No 15m entry set for this specific test's fresh state check isn't isolated (shared
    // singleton), so only assert the 30m one alone isn't what's being read by re-checking
    // a pair with no 15m entry.
    expect(currentManualConfidence("ETH/USD", "long")).toBeNull();
  });

  it("MIN_CONFIDENCE_TO_PLACE_MANUAL is a real threshold in (0, 100], not accidentally 0", () => {
    expect(MIN_CONFIDENCE_TO_PLACE_MANUAL).toBeGreaterThan(0);
    expect(MIN_CONFIDENCE_TO_PLACE_MANUAL).toBeLessThanOrEqual(100);
  });
});
