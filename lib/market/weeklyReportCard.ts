import type { JournalEntry } from "./tradeJournal";

/**
 * The weekly digest as a plain-English report card (2026-10-29, operator request: "which
 * pairs/sessions/scores actually made money, so I keep what works"). Pure -- built from
 * closed journal entries only, so every number is a real result, never an estimate.
 * Suggestions only appear once a group has MIN_TRADES_FOR_ADVICE trades, so one unlucky
 * trade never reads as a trend. Advisory only: nothing here changes a setting.
 */

const MIN_TRADES_FOR_ADVICE = 3;
// Below this, winners are mostly being closed near break-even rather than running.
const SMALL_WINNER_R = 0.5;

interface Group {
  count: number;
  wins: number;
  totalR: number;
}

function addTo(groups: Map<string, Group>, key: string | undefined, entry: JournalEntry): void {
  if (!key) return;
  const g = groups.get(key) ?? { count: 0, wins: 0, totalR: 0 };
  g.count++;
  if (entry.profit > 0) g.wins++;
  g.totalR += entry.rMultiple ?? 0;
  groups.set(key, g);
}

const fmtR = (r: number) => `${r >= 0 ? "+" : ""}${r.toFixed(1)}R`;
const ENGINE_NAME: Record<string, string> = { smc: "SMC", trend_continuation: "Trend", mean_reversion: "Range", manual: "Manual", tradingview: "TradingView" };
const SESSION_NAME: Record<string, string> = { london: "London", newyork: "New York", asia: "Asia", "off-session": "Off-hours" };

function scoreBand(confidence: number | undefined): string | undefined {
  if (confidence === undefined) return undefined;
  if (confidence >= 80) return "80+";
  if (confidence >= 75) return "75–79";
  if (confidence >= 70) return "70–74";
  return "below 70";
}

function line(name: string, g: Group): string {
  return `${name}: ${g.count} trade${g.count === 1 ? "" : "s"}, ${Math.round((g.wins / g.count) * 100)}% won, ${fmtR(g.totalR)}`;
}

export function buildWeeklyReportCard(entries: JournalEntry[]): { title: string; body: string } {
  const title = "JUDE AI — Weekly report card";
  if (entries.length === 0) return { title, body: "No closed trades this week, so there's nothing to grade yet." };

  const total: Group = { count: 0, wins: 0, totalR: 0 };
  const byPair = new Map<string, Group>();
  const byEngine = new Map<string, Group>();
  const bySession = new Map<string, Group>();
  const byScore = new Map<string, Group>();
  const winnerRs: number[] = [];

  for (const e of entries) {
    total.count++;
    if (e.profit > 0) total.wins++;
    total.totalR += e.rMultiple ?? 0;
    if (e.profit > 0 && e.rMultiple !== null) winnerRs.push(e.rMultiple);
    addTo(byPair, e.pair, e);
    addTo(byEngine, e.context?.source, e);
    addTo(bySession, e.context?.session, e);
    addTo(byScore, scoreBand(e.context?.confidence), e);
  }

  const sorted = (m: Map<string, Group>) => [...m.entries()].sort((a, b) => b[1].totalR - a[1].totalR);
  const sections: string[] = [
    `Overall: ${line("all trades", total).replace("all trades: ", "")}`,
    "",
    "By pair:",
    ...sorted(byPair).map(([k, g]) => `• ${line(k, g)}`),
  ];
  if (byEngine.size > 0) sections.push("", "By engine:", ...sorted(byEngine).map(([k, g]) => `• ${line(ENGINE_NAME[k] ?? k, g)}`));
  if (bySession.size > 0) sections.push("", "By session:", ...sorted(bySession).map(([k, g]) => `• ${line(SESSION_NAME[k] ?? k, g)}`));
  if (byScore.size > 0) sections.push("", "By score:", ...sorted(byScore).map(([k, g]) => `• ${line(k, g)}`));

  const advice: string[] = [];
  for (const [pair, g] of byPair) {
    if (g.count >= MIN_TRADES_FOR_ADVICE && g.totalR < 0) advice.push(`⚠ ${pair} lost money (${g.count} trades, ${fmtR(g.totalR)}) — consider pausing it.`);
  }
  const best = sorted(byPair)[0];
  if (best && best[1].count >= MIN_TRADES_FOR_ADVICE && best[1].totalR > 0) advice.push(`⭐ ${best[0]} did best (${fmtR(best[1].totalR)}) — keep it.`);
  const low = byScore.get("70–74");
  if (low && low.count >= MIN_TRADES_FOR_ADVICE && low.totalR < 0) {
    advice.push(`⚠ Trades scoring 70–74 lost money (${low.count} trades, ${fmtR(low.totalR)}) — consider raising the autopilot floor back to 75.`);
  }
  if (winnerRs.length >= MIN_TRADES_FOR_ADVICE) {
    const avgWin = winnerRs.reduce((a, b) => a + b, 0) / winnerRs.length;
    if (avgWin < SMALL_WINNER_R) {
      advice.push(`⚠ Winning trades only averaged ${fmtR(avgWin)} — the break-even/trailing stop is likely closing winners too early.`);
    }
  }
  if (advice.length > 0) sections.push("", "What to do:", ...advice);
  else sections.push("", "No clear problems this week — not enough trades in any group to call a trend yet, or everything held up.");

  return { title, body: sections.join("\n") };
}
