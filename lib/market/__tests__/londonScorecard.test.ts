import { describe, expect, it } from "vitest";
import { buildBreakout4hScorecard, buildLondonScorecard, edgeFadingAlert, londonScorecardText } from "../londonScorecard";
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

describe("edgeFadingAlert", () => {
  const many = (wins: number, losses: number) => [
    ...Array.from({ length: wins }, () => trade(5, 1)),
    ...Array.from({ length: losses }, () => trade(-5, 1)),
  ];
  it("stays quiet while too early or on track", () => {
    expect(edgeFadingAlert(buildLondonScorecard([trade(5, 1)], now))).toBeNull();
    expect(edgeFadingAlert(buildLondonScorecard(many(20, 10), now))).toBeNull();
  });
  it("warns when live results are below the test", () => {
    const alert = edgeFadingAlert(buildLondonScorecard(many(5, 25), now));
    expect(alert?.title).toContain("Edge check");
    expect(alert?.body).toContain("30 trades");
  });
});

describe("buildBreakout4hScorecard", () => {
  it("counts only 4h breakout trades, and the London card leaves them out", () => {
    const fourH = trade(9, 1, "breakout-breakout_4h-EURUSD-long-123");
    const london = trade(4, 1, "breakout-london_breakout-EURUSD-long-2026-11-07");
    expect(buildBreakout4hScorecard([fourH, london], now).sinceStart.trades).toBe(1);
    expect(buildLondonScorecard([fourH, london], now).sinceStart.trades).toBe(1);
  });
  it("keeps live and demo apart", () => {
    const demo = { ...trade(9, 1, "breakout-breakout_4h-EURUSD-long-123"), account: "demo" } as unknown as JournalEntry;
    expect(buildBreakout4hScorecard([demo], now, "live").sinceStart.trades).toBe(0);
    expect(buildBreakout4hScorecard([demo], now, "demo").sinceStart.trades).toBe(1);
  });
});

describe("buildEngineScorecard", () => {
  it("counts only the engine's trades on the chosen account", async () => {
    const { buildEngineScorecard } = await import("../londonScorecard");
    const smc = { ...trade(5, 1, "uuid-1"), account: "demo", context: { source: "smc" } } as unknown as JournalEntry;
    const other = { ...trade(5, 1, "uuid-2"), account: "demo", context: { source: "london_breakout" } } as unknown as JournalEntry;
    const live = { ...trade(5, 1, "uuid-3"), account: "live", context: { source: "smc" } } as unknown as JournalEntry;
    expect(buildEngineScorecard([smc, other, live], now, "demo", "smc").sinceStart.trades).toBe(1);
    expect(buildEngineScorecard([smc, other, live], now, "live", "smc").sinceStart.trades).toBe(1);
  });
});
