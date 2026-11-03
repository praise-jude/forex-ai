import { describe, expect, it } from "vitest";
import { barToEvaluate } from "../breakoutEngine";

const H4 = 4 * 60 * 60_000;
const LATE = 30 * 60_000;
const t0 = Date.UTC(2026, 10, 3, 8, 0);

describe("barToEvaluate", () => {
  it("picks the newest bar once it has closed", () => {
    expect(barToEvaluate([t0 - H4, t0], undefined, t0 + H4 + 60_000, H4, LATE)).toBe(t0);
  });

  it("ignores the still-forming bar and an already evaluated one", () => {
    expect(barToEvaluate([t0 - H4, t0], undefined, t0 + 60_000, H4, LATE)).toBe(t0 - H4);
    expect(barToEvaluate([t0 - H4, t0], t0, t0 + H4 + 60_000, H4, LATE)).toBeNull();
  });

  it("never trades a bar that closed longer ago than its lateness allowance", () => {
    expect(barToEvaluate([t0], undefined, t0 + H4 + 31 * 60_000, H4, LATE)).toBeNull();
    expect(barToEvaluate([t0], undefined, t0 + 15 * 60_000 + 6 * 60_000, 15 * 60_000, 5 * 60_000)).toBeNull();
  });
});
