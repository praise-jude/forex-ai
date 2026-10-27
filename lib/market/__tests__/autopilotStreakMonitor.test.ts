import { beforeEach, describe, expect, it } from "vitest";
import { STREAK_THRESHOLD, noteAutopilotOutcome, resetAutopilotStreakForTests } from "../autopilotStreakMonitor";

const DAY1 = Date.UTC(2026, 9, 27, 9, 0, 0);
const DAY2 = Date.UTC(2026, 9, 28, 9, 0, 0);

beforeEach(() => resetAutopilotStreakForTests());

describe("noteAutopilotOutcome", () => {
  it("alerts once the same skip reason repeats STREAK_THRESHOLD times in a row, naming the reason and pairs", () => {
    expect(noteAutopilotOutcome("skipped_sizing", "XAU/USD", DAY1)).toBeNull();
    expect(noteAutopilotOutcome("skipped_sizing", "XAG/USD", DAY1)).toBeNull();
    const alert = noteAutopilotOutcome("skipped_sizing", "XAU/USD", DAY1);
    expect(STREAK_THRESHOLD).toBe(3);
    expect(alert?.category).toBe("engine_health");
    expect(alert?.body).toContain("skipped_sizing");
    expect(alert?.body).toContain("XAU/USD, XAG/USD");
  });

  it("a different reason or a fill breaks the streak", () => {
    noteAutopilotOutcome("skipped_sizing", "GBP/USD", DAY1);
    noteAutopilotOutcome("skipped_sizing", "GBP/USD", DAY1);
    noteAutopilotOutcome("blocked: stale_price", "GBP/USD", DAY1);
    expect(noteAutopilotOutcome("skipped_sizing", "GBP/USD", DAY1)).toBeNull();

    noteAutopilotOutcome("skipped_sizing", "GBP/USD", DAY1);
    noteAutopilotOutcome("filled", "GBP/USD", DAY1);
    expect(noteAutopilotOutcome("skipped_sizing", "GBP/USD", DAY1)).toBeNull();
  });

  it("stays quiet for the same reason for the rest of the UTC day, then can alert again", () => {
    for (let i = 0; i < 3; i++) noteAutopilotOutcome("blocked: stale_price", "EUR/USD", DAY1);
    for (let i = 0; i < 5; i++) expect(noteAutopilotOutcome("blocked: stale_price", "EUR/USD", DAY1)).toBeNull();
    expect(noteAutopilotOutcome("blocked: stale_price", "EUR/USD", DAY2)).not.toBeNull();
  });

  it("ignores the operator's own deliberate choices and groups broker rejections together", () => {
    for (let i = 0; i < 5; i++) expect(noteAutopilotOutcome("blocked: analysis_mode", "GBP/USD", DAY1)).toBeNull();
    noteAutopilotOutcome("rejected: Invalid stops", "GBP/USD", DAY1);
    noteAutopilotOutcome("rejected: Market closed", "GBP/USD", DAY1);
    expect(noteAutopilotOutcome("rejected: No money", "GBP/USD", DAY1)?.body).toContain("rejected");
  });
});
