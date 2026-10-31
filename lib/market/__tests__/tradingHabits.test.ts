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

  it("warns at the third manual trade and after it, never before", () => {
    const today = (count: number) => Array.from({ length: count }, () => trade());
    expect(buildTradingHabits([], today(1), NOW).warning).toBeNull();
    expect(buildTradingHabits([], today(2), NOW).warning).toContain("number 3");
    expect(buildTradingHabits([], today(4), NOW).warning).toContain("placed 4");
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
