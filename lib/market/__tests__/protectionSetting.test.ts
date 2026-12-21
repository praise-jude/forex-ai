import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../db/optionalClient", () => ({ getOptionalDb: () => null }));

import { resetProtectionSettingsForTests, setProtection } from "../protectionSetting";
import { loadExecutionConfig } from "../executionConfig";
import { startOfWeekUtc, weeklyLossPct } from "../weeklyLoss";
import type { JournalEntry } from "../tradeJournal";

const entry = (account: "demo" | "live", profit: number, closedAt: number) => ({ account, profit, closedAt }) as unknown as JournalEntry;

describe("protection switches", () => {
  afterEach(() => {
    resetProtectionSettingsForTests();
    vi.unstubAllEnvs();
  });

  it("are off by default, so existing risk settings are unchanged", () => {
    for (const a of ["demo", "live"] as const) {
      const c = loadExecutionConfig(a);
      expect(c.breakoutOneOpenPerPair).toBe(false);
      expect(c.maxWeeklyLossPct).toBe(0);
    }
  });

  it("demo and live are switched separately", () => {
    setProtection("one_per_pair", "demo", true);
    setProtection("weekly_limit", "demo", true);
    expect(loadExecutionConfig("demo").breakoutOneOpenPerPair).toBe(true);
    expect(loadExecutionConfig("demo").maxWeeklyLossPct).toBe(5);
    expect(loadExecutionConfig("live").breakoutOneOpenPerPair).toBe(false);
    expect(loadExecutionConfig("live").maxWeeklyLossPct).toBe(0);
    setProtection("one_per_pair", "demo", false);
    expect(loadExecutionConfig("demo").breakoutOneOpenPerPair).toBe(false);
  });

  it("the weekly limit size can be set with MAX_WEEKLY_LOSS_PCT", () => {
    vi.stubEnv("MAX_WEEKLY_LOSS_PCT", "3");
    setProtection("weekly_limit", "live", true);
    expect(loadExecutionConfig("live").maxWeeklyLossPct).toBe(3);
  });
});

describe("weekly loss", () => {
  const wed = Date.UTC(2026, 11, 16, 12); // Wed 16 Dec 2026
  it("the week starts Monday 00:00 UTC", () => {
    expect(startOfWeekUtc(wed)).toBe(Date.UTC(2026, 11, 14));
    expect(startOfWeekUtc(Date.UTC(2026, 11, 20, 23))).toBe(Date.UTC(2026, 11, 14));
  });
  it("counts only this week and this account, as a percent of the week's starting equity", () => {
    const entries = [entry("demo", -300, wed - 3600_000), entry("demo", -200, wed - 7200_000), entry("demo", -999, Date.UTC(2026, 11, 13)), entry("live", -50, wed - 1000)];
    // week net = -500, equity now 9500 -> started at 10000 -> 5%
    expect(weeklyLossPct(entries, "demo", wed, 9500)).toBeCloseTo(5, 5);
  });
  it("is 0 when the week is in profit", () => {
    expect(weeklyLossPct([entry("demo", 400, wed - 1000)], "demo", wed, 10400)).toBe(0);
  });
});

import { failedBreakoutBlock } from "../failedBreakout";
import { buildStrategyHealth } from "../strategyHealth";

describe("failed-trade cooldown", () => {
  const now = Date.UTC(2026, 11, 16, 12);
  const stop = (pair: string, minsAgo: number, account = "demo") => ({ account, pair, reason: "stop_loss", closedAt: now - minsAgo * 60_000, signalId: "breakout-london_breakout-x" }) as unknown as JournalEntry;
  it("is off at 0, blocks the same pair inside the window, not other pairs or old stops", () => {
    expect(failedBreakoutBlock([stop("AUD/JPY", 10)], "demo", "AUD/JPY", now, 0)).toBeNull();
    expect(failedBreakoutBlock([stop("AUD/JPY", 10)], "demo", "AUD/JPY", now, 240)).toContain("stopped out");
    expect(failedBreakoutBlock([stop("AUD/JPY", 10)], "demo", "EUR/USD", now, 240)).toBeNull();
    expect(failedBreakoutBlock([stop("AUD/JPY", 300)], "demo", "AUD/JPY", now, 240)).toBeNull();
    expect(failedBreakoutBlock([stop("AUD/JPY", 10)], "live", "AUD/JPY", now, 240)).toBeNull();
  });
  it("is switched per account", () => {
    setProtection("failed_breakout_cooldown", "demo", true);
    expect(loadExecutionConfig("demo").failedBreakoutCooldownMin).toBe(240);
    expect(loadExecutionConfig("live").failedBreakoutCooldownMin).toBe(0);
  });
});

describe("strategy health", () => {
  const t = (r: number, i: number) => ({ account: "demo", rMultiple: r, closedAt: i, signalId: "breakout-breakout_4h-x", context: null }) as unknown as JournalEntry;
  it("says too early with few trades, and warns on a clear losing run", () => {
    expect(buildStrategyHealth([t(-1, 1), t(1.5, 2)], "demo")[0].status).toBe("too_early");
    const bad = Array.from({ length: 10 }, (_, i) => t(-1, i));
    const h = buildStrategyHealth(bad, "demo")[0];
    expect(h.engine).toBe("4H breakout");
    expect(h.status).toBe("warning");
    expect(h.lossStreak).toBe(10);
  });
  it("calls a winning run healthy", () => {
    const good = Array.from({ length: 10 }, (_, i) => t(i % 2 ? -1 : 2, i));
    expect(buildStrategyHealth(good, "demo")[0].status).toBe("healthy");
  });
});
