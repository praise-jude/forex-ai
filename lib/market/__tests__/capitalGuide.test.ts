import { describe, expect, it } from "vitest";
import { capitalGuide } from "../capitalGuide";

describe("capitalGuide", () => {
  it("at a small balance only the main FX pairs are unlocked, with progress toward oil/silver", () => {
    const g = capitalGuide(70);
    expect(g.unlocked.flatMap((t) => t.pairs)).toEqual(["EUR/USD", "GBP/USD", "USD/CAD"]);
    expect(g.next?.pairs).toEqual(["USOIL", "XAG/USD"]);
    expect(g.progress).toBeCloseTo(70 / 300);
  });

  it("unlocks oil/silver at $300 and gold at $500", () => {
    expect(capitalGuide(300).unlocked.flatMap((t) => t.pairs)).toContain("USOIL");
    expect(capitalGuide(499).locked.flatMap((t) => t.pairs)).toEqual(["XAU/USD"]);
    expect(capitalGuide(500).next).toBeNull();
  });

  it("treats an unknown balance as zero", () => {
    expect(capitalGuide(null).unlocked).toHaveLength(1);
  });
});
