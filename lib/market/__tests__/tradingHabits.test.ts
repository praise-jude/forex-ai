import { describe, expect, it } from "vitest";
import { buildTradingHabits, HABIT_WINDOW_TRADES } from "../tradingHabits";
import type { JournalEntry } from "../tradeJournal";
import type { ExecutedTrade } from "../types";

const NOW = Date.UTC(2026, 10, 2, 12);

function entry(profit: number, overrides: Partial<JournalEntry> = {}, source = "manual"): JournalEntry {
  return { account: "live", profit, reason: "other", closedAt: NOW - 1000, context: { source }, ...overrides } as unknown as JournalEntry;
}

function trade(overrides: Partial<ExecutedTrade> = {}): ExecutedTrade {
  return { account: "live", status: "filled", signalId: "manual-1", attemptedAt: NOW - 1000, ...overrides } as ExecutedTrade;
}

describe("buildTradingHabits", () => {
  it("shows how many small wins one loss takes back", () => {
    const entries = [...Array.from({ length: 7 }, () => entry(1)), entry(-7, { reason: "stop_loss" })];
    const { results } = buildTradingHabits(entries, [], NOW);

    expect(results).toMatchObject({ trades: 8, winRatePct: 88, averageWin: 1, averageLoss: 7, winsToCoverLoss: 7, winRateNeededPct: 88 });
    expect(results?.advice).toContain("too small");
  });

  it("waits for enough trades, and judges only live manual trades", () => {
    expect(buildTradingHabits([entry(1), entry(-1)], [], NOW).results).toBeNull();

    const others = [entry(5, {}, "smc"), entry(5, { account: "demo" }), entry(5, { context: null })];
    expect(buildTradingHabits([...others, ...others], [], NOW).results).toBeNull();
  });

  it("uses only the most recent trades, so old account sizes fade out", () => {
    const old = Array.from({ length: 10 }, () => entry(-100, { closedAt: NOW - 1_000_000 }));
    const recent = Array.from({ length: HABIT_WINDOW_TRADES }, () => entry(2));
    expect(buildTradingHabits([...old, ...recent], [], NOW).results).toMatchObject({ trades: HABIT_WINDOW_TRADES, averageLoss: null, winsToCoverLoss: null });
  });

  it("praises wins that are clearly bigger than losses", () => {
    const entries = [entry(3), entry(3), entry(3), entry(-2), entry(-2)];
    expect(buildTradingHabits(entries, [], NOW).results?.advice).toContain("Good");
  });

  it("warns at the tenth manual trade and after it, never before", () => {
    const today = (count: number) => Array.from({ length: count }, () => trade());
    expect(buildTradingHabits([], today(8), NOW).warning).toBeNull();
    expect(buildTradingHabits([], today(9), NOW).warning).toContain("number 10");
    expect(buildTradingHabits([], today(11), NOW).warning).toContain("placed 11");
  });

  it("follows the operator's own daily plan when one is set", () => {
    const today = (count: number) => Array.from({ length: count }, () => trade());
    const habits = buildTradingHabits([], today(3), NOW, null, 4);
    expect(habits.manualPerDay).toBe(4);
    expect(habits.warning).toContain("number 4");
    expect(buildTradingHabits([], today(5), NOW, null, 4).warning).toContain("Your plan is 4");
  });

  it("warns after two manual losses in a row today, and a win resets it", () => {
    const minutesAgo = (minutes: number) => ({ closedAt: NOW - minutes * 60_000 });
    const twoLosses = [entry(-5, minutesAgo(1)), entry(-5, minutesAgo(2)), entry(3, minutesAgo(3))];
    expect(buildTradingHabits(twoLosses, [], NOW)).toMatchObject({ lossesInRow: 2, warning: expect.stringContaining("2 losses in a row") });

    const winSince = [entry(3, minutesAgo(1)), entry(-5, minutesAgo(2)), entry(-5, minutesAgo(3))];
    expect(buildTradingHabits(winSince, [], NOW)).toMatchObject({ lossesInRow: 0, warning: null });
  });

  it("doesn't carry yesterday's losses, or autopilot's, into today", () => {
    const yesterday = NOW - 24 * 60 * 60 * 1000;
    const entries = [entry(-5, { closedAt: yesterday }), entry(-5, { closedAt: yesterday - 1000 }), entry(-5, {}, "smc"), entry(-5, { account: "demo" })];
    expect(buildTradingHabits(entries, [], NOW).lossesInRow).toBe(0);
  });

  it("shows both warnings together when both apply, and passes equity through", () => {
    const losses = [entry(-5, { closedAt: NOW - 1000 }), entry(-5, { closedAt: NOW - 2000 })];
    const habits = buildTradingHabits(losses, Array.from({ length: 10 }, () => trade()), NOW, 577.29);
    expect(habits.warning).toContain("2 losses in a row");
    expect(habits.warning).toContain("placed 10");
    expect(habits.equity).toBe(577.29);
  });

  it("counts only today's filled live manual trades", () => {
    const trades = [
      trade(),
      trade({ signalId: "autopilot-signal" }),
      trade({ status: "rejected" }),
      trade({ account: "demo" }),
      trade({ attemptedAt: NOW - 24 * 60 * 60 * 1000 }),
    ];
    expect(buildTradingHabits([], trades, NOW).manualToday).toBe(1);
  });
});
