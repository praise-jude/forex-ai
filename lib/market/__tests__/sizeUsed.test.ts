import { describe, expect, it } from "vitest";
import { isSmallSize, typicalRiskDollars } from "../sizeUsed";

describe("size used", () => {
  it("uses the median risk and ignores trades with no figure", () => {
    expect(typicalRiskDollars([{ riskDollars: 120 }, { riskDollars: 10 }, { riskDollars: 130 }, { riskDollars: null }])).toBe(120);
    expect(typicalRiskDollars([])).toBeNull();
  });
  it("calls a trade small only when under half the typical size", () => {
    expect(isSmallSize(10, 120)).toBe(true);
    expect(isSmallSize(70, 120)).toBe(false);
    expect(isSmallSize(null, 120)).toBe(false);
    expect(isSmallSize(10, null)).toBe(false);
  });
});
