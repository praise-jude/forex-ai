import { describe, expect, it } from "vitest";
import { ABSOLUTE_RISK_CEILING_PCT, MAX_OVERRIDE_MULTIPLE, normalizeRiskPctOverride } from "../riskOverride";

describe("normalizeRiskPctOverride", () => {
  it("treats undefined as no override", () => {
    expect(normalizeRiskPctOverride(undefined, 0.25)).toEqual({ value: undefined, wasCapped: false });
  });

  it("treats zero or negative as no override", () => {
    expect(normalizeRiskPctOverride(0, 0.25)).toEqual({ value: undefined, wasCapped: false });
    expect(normalizeRiskPctOverride(-0.5, 0.25)).toEqual({ value: undefined, wasCapped: false });
  });

  it("treats NaN/Infinity as no override", () => {
    expect(normalizeRiskPctOverride(NaN, 0.25)).toEqual({ value: undefined, wasCapped: false });
    expect(normalizeRiskPctOverride(Infinity, 0.25)).toEqual({ value: undefined, wasCapped: false });
  });

  it("the real gap this fixes: a value EQUAL to the configured default is not a genuine override", () => {
    // This is exactly what ManualTradeWidget/OnDemandSignalWidget send when the operator
    // never touched the risk field -- must NOT count as a deliberate override, or every
    // manual trade silently loses de-escalation/adaptive-sizing protection.
    expect(normalizeRiskPctOverride(0.25, 0.25)).toEqual({ value: undefined, wasCapped: false });
  });

  it("a value within floating-point noise of the default is still treated as no override", () => {
    expect(normalizeRiskPctOverride(0.25000005, 0.25)).toEqual({ value: undefined, wasCapped: false });
  });

  it("a genuinely different value within the ceiling passes through unchanged", () => {
    expect(normalizeRiskPctOverride(0.5, 0.25)).toEqual({ value: 0.5, wasCapped: false });
  });

  it("caps a genuine override at riskPerTradePct * MAX_OVERRIDE_MULTIPLE when that's the tighter ceiling", () => {
    // 0.25 * 3 = 0.75, well under the absolute 2% ceiling.
    const result = normalizeRiskPctOverride(5, 0.25);
    expect(result.value).toBeCloseTo(0.25 * MAX_OVERRIDE_MULTIPLE, 10);
    expect(result.wasCapped).toBe(true);
  });

  it("caps a genuine override at ABSOLUTE_RISK_CEILING_PCT when the multiple would exceed it", () => {
    // 1% * 3 = 3%, above the absolute 2% ceiling -- the absolute ceiling wins.
    const result = normalizeRiskPctOverride(10, 1);
    expect(result.value).toBe(ABSOLUTE_RISK_CEILING_PCT);
    expect(result.wasCapped).toBe(true);
  });

  it("a fat-fingered value (e.g. 25 instead of 0.25) is capped, not passed through raw", () => {
    const result = normalizeRiskPctOverride(25, 0.25);
    expect(result.value).toBeLessThan(1);
    expect(result.wasCapped).toBe(true);
  });

  it("never returns a value larger than what was requested", () => {
    const result = normalizeRiskPctOverride(1, 0.25);
    expect(result.value).toBeLessThanOrEqual(1);
  });
});
