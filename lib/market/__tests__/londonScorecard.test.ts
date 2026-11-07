import { describe, expect, it } from "vitest";
import { buildLondonScorecard, londonScorecardText } from "../londonScorecard";
import type { JournalEntry } from "../tradeJournal";

const now = Date.UTC(2026, 10, 7, 12, 0);
const DAY = 24 * 60 * 60 * 1000;
const trade = (profit: number, daysAgo: number, signalId = "breakout-x"): JournalEntry =>
  ({ signalId, account: "live", profit, rMultiple: profit > 0 ? 1.5 : -1, closedAt: now - daysAgo * DAY }) as unknown as JournalEntry;

describe("buildLondonScorecard", () => {
  it("counts only live breakout trades, this week and since start", () => {
    const card = buildLondonScorecard([trade(7.82, 1), trade(-5, 10), trade(3, 1, "manual-1")], now);
    expect(card.week).toMatchObject({ trades: 1, wins: 1, netUsd: 7.82 });
    expect(card.sinceStart).toMatchObject({ trades: 2, wins: 1 });
  });

  it("says too early until enough trades have closed", () => {
    expect(buildLondonScorecard([trade(7.82, 1)], now).verdict).toBe("too_early");
  });

  it("is on track when making money, and warns when well below the test", () => {
    const good = Array.from({ length: 24 }, (_, i) => trade(i % 2 ? 7.5 : -5, i));
    expect(buildLondonScorecard(good, now).verdict).toBe("on_track");
    const bad = Array.from({ length: 24 }, (_, i) => trade(i % 4 ? -5 : 5, i));
    expect(buildLondonScorecard(bad, now).verdict).toBe("well_below_test");
  });

  it("reads plainly as text", () => {
    expect(londonScorecardText(buildLondonScorecard([trade(7.82, 1)], now))).toContain("This week: 1 trade, 1 win, +$7.82");
  });
});
