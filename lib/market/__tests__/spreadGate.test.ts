import { describe, expect, it } from "vitest";
import { checkSpreadPips } from "../spreadGate";

describe("checkSpreadPips", () => {
  it("allows a normal spread", () => {
    expect(checkSpreadPips({ pair: "EUR/USD", bid: 1.1, ask: 1.10008, pip: 0.0001 }).allowed).toBe(true);
  });
  it("blocks a spread over the ceiling", () => {
    const r = checkSpreadPips({ pair: "EUR/USD", bid: 1.1, ask: 1.1003, pip: 0.0001 });
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.reason).toContain("3.0 pips");
  });
  it("has no ceiling for an unlisted pair and tolerates missing quotes", () => {
    expect(checkSpreadPips({ pair: "USOIL", bid: 70, ask: 71, pip: 0.01 }).allowed).toBe(true);
    expect(checkSpreadPips({ pair: "EUR/USD", bid: undefined, ask: undefined, pip: 0.0001 }).allowed).toBe(true);
  });
});
