import { describe, expect, it } from "vitest";
import { buildWeeklyReportCard } from "../weeklyReportCard";
import type { JournalEntry } from "../tradeJournal";

function entry(pair: string, profit: number, r: number, ctx: { source?: string; session?: string; confidence?: number } = {}): JournalEntry {
  return {
    id: `${pair}-${Math.random()}`,
    signalId: "s",
    account: "live",
    pair,
    timeframe: "15m",
    direction: "long",
    entryPrice: 1,
    exitPrice: 1,
    profit,
    riskDollars: 10,
    rMultiple: r,
    reason: "tp",
    closedAt: Date.now(),
    context: { source: "smc", session: "london", confidence: 82, ...ctx },
  } as unknown as JournalEntry;
}

describe("buildWeeklyReportCard", () => {
  it("says there's nothing to grade when there are no trades", () => {
    expect(buildWeeklyReportCard([]).body).toMatch(/No closed trades/);
  });

  it("groups by pair, engine, session and score with real totals", () => {
    const { body } = buildWeeklyReportCard([entry("EUR/USD", 20, 2), entry("EUR/USD", -10, -1), entry("USOIL", -10, -1, { source: "trend_continuation", session: "newyork", confidence: 72 })]);
    expect(body).toMatch(/Overall: 3 trades, 33% won, \+0\.0R/);
    expect(body).toMatch(/• EUR\/USD: 2 trades, 50% won, \+1\.0R/);
    expect(body).toMatch(/• Trend: 1 trade, 0% won, -1\.0R/);
    expect(body).toMatch(/• New York: 1 trade/);
    expect(body).toMatch(/• 70–74: 1 trade/);
  });

  it("only advises once a group has enough trades, and flags a losing pair", () => {
    const one = buildWeeklyReportCard([entry("USOIL", -10, -1)]).body;
    expect(one).not.toMatch(/consider pausing/);
    const three = buildWeeklyReportCard([entry("USOIL", -10, -1), entry("USOIL", -10, -1), entry("USOIL", 5, 0.5)]).body;
    expect(three).toMatch(/⚠ USOIL lost money \(3 trades, -1\.5R\) — consider pausing it/);
  });

  it("flags a losing 70–74 score band and winners being cut short", () => {
    const low = (p: number, r: number) => entry("GBP/USD", p, r, { confidence: 71 });
    const { body } = buildWeeklyReportCard([low(-10, -1), low(-10, -1), low(1, 0.1), entry("EUR/USD", 1, 0.1), entry("EUR/USD", 2, 0.2)]);
    expect(body).toMatch(/Trades scoring 70–74 lost money/);
    expect(body).toMatch(/Winning trades only averaged \+0\.1R/);
  });

  it("praises the best pair when it clearly made money", () => {
    const { body } = buildWeeklyReportCard([entry("XAU/USD", 20, 2), entry("XAU/USD", 20, 2), entry("XAU/USD", -10, -1)]);
    expect(body).toMatch(/⭐ XAU\/USD did best \(\+3\.0R\) — keep it/);
  });
});
