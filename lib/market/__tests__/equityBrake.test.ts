import { describe, expect, it } from "vitest";
import { equityBrake } from "../equityBrake";
import type { JournalEntry } from "../tradeJournal";

const t = (r: number, i: number, account: "live" | "demo" = "live"): JournalEntry =>
  ({ signalId: `breakout-${i}`, account, rMultiple: r, closedAt: 1_000 + i, profit: r }) as unknown as JournalEntry;
const run = (rs: number[], account: "live" | "demo" = "live") => rs.map((r, i) => t(r, i, account));

describe("equityBrake", () => {
  it("is off with no trades or a small dip", () => {
    expect(equityBrake([]).multiplier).toBe(1);
    expect(equityBrake(run([1, -1, -1, 1])).active).toBe(false);
  });
  it("halves size once 4R below the best", () => {
    const s = equityBrake(run([2, -1, -1, -1, -1]));
    expect(s).toMatchObject({ active: true, multiplier: 0.5, drawdownR: 4 });
  });
  it("stays on until the curve is back within 2R of its best", () => {
    expect(equityBrake(run([2, -1, -1, -1, -1, 1])).active).toBe(true); // 3R down
    expect(equityBrake(run([2, -1, -1, -1, -1, 1, 1])).active).toBe(false); // 2R down
  });
  it("ignores the other account", () => {
    expect(equityBrake(run([2, -1, -1, -1, -1], "demo"), "live").active).toBe(false);
  });
});
