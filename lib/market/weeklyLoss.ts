import type { AccountKey } from "./types";
import type { JournalEntry } from "./tradeJournal";

/** Monday 00:00 UTC of the week containing `now`. */
export function startOfWeekUtc(now: number): number {
  const d = new Date(now);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day);
}

/** Net profit (account currency) of the account's trades closed since Monday 00:00 UTC. */
export function weekNetProfit(entries: JournalEntry[], account: AccountKey, now: number): number {
  const from = startOfWeekUtc(now);
  return entries.filter((e) => e.account === account && e.closedAt >= from && e.closedAt <= now).reduce((sum, e) => sum + e.profit, 0);
}

/** This week's loss as a percent of the equity the week started with (start = current equity - week profit). 0 when not losing. */
export function weeklyLossPct(entries: JournalEntry[], account: AccountKey, now: number, currentEquity: number): number {
  const net = weekNetProfit(entries, account, now);
  const startEquity = currentEquity - net;
  if (net >= 0 || startEquity <= 0) return 0;
  return (-net / startEquity) * 100;
}
