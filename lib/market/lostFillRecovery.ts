import { getAccountInformation, getOpenPositions } from "./metaApiConnection";
import { positionStore } from "./positionStore";
import { sendNotification } from "./pushNotifier";
import { riskState } from "./riskState";
import { formatPrice } from "./format";
import type { AccountKey, ExecutedTrade, OpenPosition } from "./types";

/**
 * An order "rejected" by a broker timeout can still have filled (2026-11-10: at 09:15 UTC
 * MetaApi lost the broker for a few minutes, answered the London GBP/USD short and USD/CAD
 * long with "not connected to broker", yet both opened in MT5 with the exact lots, stop and
 * target sent). Left alone they show as "outside" trades the journal and scorecard never
 * count. Once a minute this matches each such rejection to an open position the app doesn't
 * already own and records it as filled.
 */

const CHECK_INTERVAL_MS = 60_000;
/** Only a recent rejection can still be an open, unclaimed fill. */
const MAX_AGE_MS = 12 * 60 * 60 * 1000;
/** A definitive broker "no" (invalid stops, no money) never filled; only a lost reply might have. */
const LOST_REPLY = /not connected to broker|timed? ?out|timeout/i;

const sameLevel = (a: number | undefined, b: number) => a !== undefined && Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b));

/** Pure. Each lost-reply rejection paired with the one unowned open position that carries its
 * exact pair, direction, lots, stop and target; a position is paired at most once. */
export function matchLostFills(trades: ExecutedTrade[], positions: OpenPosition[], account: AccountKey, now: number): { trade: ExecutedTrade; position: OpenPosition }[] {
  const owned = new Set(trades.filter((t) => t.account === account && t.status === "filled" && t.brokerPositionId).map((t) => t.brokerPositionId));
  const matches: { trade: ExecutedTrade; position: OpenPosition }[] = [];
  const candidates = trades
    .filter((t) => t.account === account && t.status === "rejected" && now - t.attemptedAt <= MAX_AGE_MS && LOST_REPLY.test(t.rejectReason ?? ""))
    .sort((a, b) => a.attemptedAt - b.attemptedAt);
  for (const trade of candidates) {
    const position = positions.find(
      (p) =>
        !owned.has(p.id) &&
        p.pair === trade.pair &&
        p.direction === trade.direction &&
        Math.abs(p.lots - trade.requestedLots) < 1e-9 &&
        sameLevel(p.stopLoss, trade.stopLoss) &&
        sameLevel(p.takeProfit, trade.takeProfit)
    );
    if (!position) continue;
    owned.add(position.id);
    matches.push({ trade, position });
  }
  return matches;
}

function checkOnce(account: AccountKey, now: number): void {
  for (const { trade, position } of matchLostFills(positionStore.all(), getOpenPositions(account), account, now)) {
    positionStore.markFilled(trade.signalId, { filledEntry: position.openPrice, brokerPositionId: position.id, filledAt: trade.attemptedAt }, account);
    const equity = getAccountInformation(account)?.equity;
    if (equity !== undefined) riskState.recordTradeOpened(now, equity, account);
    console.log(`[lostFill] ${trade.pair} ${trade.direction} ${trade.signalId} (${account}) was reported rejected but filled as position ${position.id} -- recorded`);
    void sendNotification({
      category: "trade_opened",
      title: `JUDE AI — Order went through after all: ${trade.pair}`,
      body: `The broker timed out, but the ${trade.direction === "long" ? "LONG" : "SHORT"} ${trade.requestedLots} lots @ ${formatPrice(trade.pair, position.openPrice)} did open. It's the autopilot's trade, with its stop and target set (${account}).`,
      data: { signalId: trade.signalId, pair: trade.pair, account },
    });
  }
}

const globalKey = Symbol.for("forex-ai.lostFillRecovery");
type GlobalWithState = typeof globalThis & { [globalKey]?: boolean };
const g = globalThis as GlobalWithState;

export function startLostFillRecovery(): void {
  if (g[globalKey]) return;
  g[globalKey] = true;
  setInterval(() => {
    try {
      checkOnce("live", Date.now());
    } catch (error) {
      console.error("[lostFill] check failed:", error);
    }
  }, CHECK_INTERVAL_MS);
}
