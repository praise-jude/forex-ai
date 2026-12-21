import { describe, expect, it } from "vitest";
import { qualityBand, tradeQualityScore } from "../tradeQuality";

const base = { direction: "long" as const, confidence: 80, adx: 30, signerBDirection: "long" as const, session: "london", regime: "strong_uptrend", newsStatus: "clear" as const };

describe("trade quality score", () => {
  it("is high when everything agrees and low when it does not", () => {
    expect(tradeQualityScore(base)).toBeGreaterThanOrEqual(85);
    const bad = tradeQualityScore({ ...base, confidence: 40, adx: 8, signerBDirection: "short", session: "off-session", regime: "strong_downtrend", newsStatus: "high_impact_soon" });
    expect(bad).toBeLessThan(50);
  });
  it("leaves out what was not measured and scales the rest", () => {
    const s = tradeQualityScore({ ...base, adx: NaN, signerBDirection: "unavailable", newsStatus: "unavailable" });
    expect(s).toBeGreaterThan(80);
    expect(s).toBeLessThanOrEqual(100);
  });
  it("gives no score when too little was measured", () => {
    expect(tradeQualityScore({ ...base, confidence: 0, adx: 0, signerBDirection: "unavailable", newsStatus: "unavailable" })).toBeNull();
  });
  it("bands follow the brief", () => {
    expect([49, 50, 64, 65, 74, 75, 84, 85].map(qualityBand)).toEqual(["Reject (0-49)", "Wait (50-64)", "Wait (50-64)", "Moderate (65-74)", "Moderate (65-74)", "Strong (75-84)", "Strong (75-84)", "Very strong (85-100)"]);
  });
});
