import { describe, expect, it } from "vitest";
import { capitalGuide } from "../capitalGuide";

describe("capitalGuide", () => {
  it("at a small balance only the London breakout pairs are unlocked, with progress toward oil", () => {
    const g = capitalGuide(70);
    expect(g.unlocked.flatMap((t) => t.pairs)).toEqual(["EUR/USD", "GBP/USD", "AUD/USD", "USD/CAD", "AUD/JPY"]);
    expect(g.next?.pairs).toEqual(["USOIL"]);
    expect(g.progress).toBeCloseTo(70 / 300);
  });

  it("unlocks oil at $300, the last tier", () => {
    expect(capitalGuide(300).unlocked.flatMap((t) => t.pairs)).toContain("USOIL");
    expect(capitalGuide(300).next).toBeNull();
  });

  it("treats an unknown balance as zero", () => {
    expect(capitalGuide(null).unlocked).toHaveLength(1);
  });
});
