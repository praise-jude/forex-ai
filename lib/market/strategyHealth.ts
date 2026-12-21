import type { AccountKey } from "./types";
import type { JournalEntry } from "./tradeJournal";
import { engineLabelFor } from "./engineLabel";

/** Strategy health (operator plan 2026-12-21, step 2). It only WARNS -- it never pauses an engine. */
export const HEALTH_WINDOW = 20;
export const HEALTH_MIN_TRADES = 8;

export type HealthStatus = "too_early" | "healthy" | "weak" | "warning";

export interface EngineHealth {
  engine: string;
  trades: number;
  wins: number;
  winRatePct: number;
  netR: number;
  profitFactor: number | null;
  /** Losing trades in a row, newest first. */
  lossStreak: number;
  status: HealthStatus;
  note: string;
}

export function buildStrategyHealth(entries: JournalEntry[], account: AccountKey): EngineHealth[] {
  const byEngine = new Map<string, JournalEntry[]>();
  for (const e of entries) {
    if (e.account !== account || e.rMultiple === null) continue;
    const label = engineLabelFor(e);
    if (label === "Manual" || label === "Manual test") continue;
    byEngine.set(label, [...(byEngine.get(label) ?? []), e]);
  }
  const out: EngineHealth[] = [];
  for (const [engine, all] of byEngine) {
    const recent = all.sort((a, b) => b.closedAt - a.closedAt).slice(0, HEALTH_WINDOW);
    const rs = recent.map((e) => e.rMultiple as number);
    const winsR = rs.filter((r) => r > 0).reduce((s, r) => s + r, 0);
    const lossR = -rs.filter((r) => r < 0).reduce((s, r) => s + r, 0);
    const netR = rs.reduce((s, r) => s + r, 0);
    const profitFactor = lossR > 0 ? Math.round((winsR / lossR) * 100) / 100 : null;
    let lossStreak = 0;
    for (const r of rs) {
      if (r < 0) lossStreak++;
      else break;
    }
    let status: HealthStatus = "healthy";
    let note = "Doing fine over its last trades.";
    if (rs.length < HEALTH_MIN_TRADES) {
      status = "too_early";
      note = `Only ${rs.length} trades so far. Need ${HEALTH_MIN_TRADES} before judging.`;
    } else if (netR <= -5 || (profitFactor !== null && profitFactor < 0.7) || lossStreak >= 5) {
      status = "warning";
      note = "Losing clearly over its last trades. Consider turning it OFF or testing it on demo only.";
    } else if (netR < 0 || (profitFactor !== null && profitFactor < 1)) {
      status = "weak";
      note = "Slightly losing over its last trades. Keep watching.";
    }
    out.push({
      engine,
      trades: rs.length,
      wins: rs.filter((r) => r > 0).length,
      winRatePct: Math.round((rs.filter((r) => r > 0).length / rs.length) * 100),
      netR: Math.round(netR * 100) / 100,
      profitFactor,
      lossStreak,
      status,
      note,
    });
  }
  return out.sort((a, b) => b.trades - a.trades);
}
