import type { AccountKey, Pair } from "./types";
import type { JournalEntry } from "./tradeJournal";

/** A reason string when this pair was stopped out within the last `cooldownMin` minutes on this account; null otherwise (or when off). */
export function failedBreakoutBlock(entries: JournalEntry[], account: AccountKey, pair: Pair, now: number, cooldownMin: number): string | null {
  if (cooldownMin <= 0) return null;
  const since = now - cooldownMin * 60_000;
  const last = entries
    .filter((e) => e.account === account && e.pair === pair && e.reason === "stop_loss" && e.closedAt >= since && e.closedAt <= now && !e.signalId.startsWith("manual-"))
    .sort((a, b) => b.closedAt - a.closedAt)[0];
  if (!last) return null;
  const minsLeft = Math.ceil((last.closedAt + cooldownMin * 60_000 - now) / 60_000);
  return `${pair} was stopped out recently -- waiting ${minsLeft} more minute(s) before trading it again`;
}
