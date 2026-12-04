import { describe, expect, it } from "vitest";
import { carriedLossInto, computeFee, copiedPositionIds, monthRange, netCopiedProfit, type Deal, type FeeLedger } from "../feeModel";

const entry = (positionId: string, comment = "FXAI EUR/USD", commission = -0.5): Deal => ({ id: `in-${positionId}`, positionId, entryType: "DEAL_ENTRY_IN", comment, commission, profit: 0 });
const exit = (positionId: string, profit: number, swap = 0): Deal => ({ id: `out-${positionId}`, positionId, entryType: "DEAL_ENTRY_OUT", comment: "[tp 1.1]", profit, swap, commission: 0 });

describe("netCopiedProfit", () => {
  it("counts only copied positions that closed, with commission and swap", () => {
    const deals = [entry("1"), exit("1", 30, -1), entry("2", "my own trade"), exit("2", 500), { id: "dep", type: "DEAL_TYPE_BALANCE", profit: 1000 }];
    expect(netCopiedProfit(deals)).toEqual({ net: 28.5, trades: 1 }); // 30 - 1 swap - 0.5 commission
  });
  it("ignores a copied position that is still open", () => {
    expect(netCopiedProfit([entry("1")])).toEqual({ net: 0, trades: 0 });
  });
  it("takes entry deals from an earlier window for a position that closed this month", () => {
    expect(netCopiedProfit([exit("9", 20)], [entry("9")])).toEqual({ net: 19.5, trades: 1 });
  });
  it("finds the copier's positions by the FXAI comment only", () => {
    expect([...copiedPositionIds([entry("1"), entry("2", "manual")])]).toEqual(["1"]);
  });
});

describe("computeFee (20% of net profit, with a high-water mark)", () => {
  it("charges 20% of a profitable month", () => {
    expect(computeFee(100, 0)).toMatchObject({ chargeable: 100, fee: 20, carriedLossOut: 0 });
  });
  it("charges nothing on a losing month and carries the loss forward", () => {
    expect(computeFee(-40, 0)).toMatchObject({ fee: 0, carriedLossOut: 40 });
  });
  it("makes a later profit win back the carried loss first", () => {
    expect(computeFee(100, 40)).toMatchObject({ chargeable: 60, fee: 12, carriedLossOut: 0 });
    expect(computeFee(25, 40)).toMatchObject({ chargeable: 0, fee: 0, carriedLossOut: 15 });
  });
  it("never produces a negative fee and rounds to cents", () => {
    expect(computeFee(33.33, 0).fee).toBe(6.67);
    expect(computeFee(0, 0).fee).toBe(0);
  });
});

describe("ledger helpers", () => {
  const ledger: FeeLedger = {
    statements: [
      { month: "2026-11", carriedLossOut: 10 } as never,
      { month: "2026-12", carriedLossOut: 25 } as never,
    ],
  };
  it("brings in the latest earlier month's carried loss", () => {
    expect(carriedLossInto(ledger, "2027-01")).toBe(25);
    expect(carriedLossInto(ledger, "2026-12")).toBe(10);
    expect(carriedLossInto(ledger, "2026-11")).toBe(0);
  });
  it("reads a month range and rejects bad input", () => {
    expect(monthRange("2026-12")).toEqual({ fromMs: Date.UTC(2026, 11, 1), toMs: Date.UTC(2027, 0, 1) });
    expect(monthRange("2026-13")).toBeNull();
    expect(monthRange("december")).toBeNull();
  });
});
