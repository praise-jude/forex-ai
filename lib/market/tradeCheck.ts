/**
 * The plain-words check shown above the manual Place button: what a planned trade risks,
 * what it could make, and whether the reward is worth it. Operator request 2026-11-01,
 * after their journal showed an average loss about 7 times the average win. Only ever
 * informs. It never blocks a trade. Mirrored in forex-ai-mobile's lib/market/tradeCheck.ts.
 */

export const GOOD_REWARD_MULTIPLE = 1.5;

export interface TradeCheckInput {
  direction: "long" | "short";
  entry: number;
  stopLoss: number;
  takeProfit: number;
  /** Null when the account isn't readable yet: the money line is then left out. */
  equity: number | null;
  riskPct: number;
}

export interface TradeCheck {
  tone: "good" | "warning" | "problem";
  message: string;
  /** Null for a plan with a level on the wrong side, or before the account is readable. */
  money: string | null;
}

const dollars = (value: number) => `$${value.toFixed(2)}`;

export function checkTrade({ direction, entry, stopLoss, takeProfit, equity, riskPct }: TradeCheckInput): TradeCheck | null {
  if (![entry, stopLoss, takeProfit].every((v) => Number.isFinite(v) && v > 0)) return null;

  const isBuy = direction === "long";
  const risk = isBuy ? entry - stopLoss : stopLoss - entry;
  const reward = isBuy ? takeProfit - entry : entry - takeProfit;
  if (risk <= 0) return { tone: "problem", message: `⚠ Your stop-loss must be ${isBuy ? "below" : "above"} the current price for a ${isBuy ? "Buy" : "Sell"}.`, money: null };
  if (reward <= 0) return { tone: "problem", message: `⚠ Your take-profit must be ${isBuy ? "above" : "below"} the current price for a ${isBuy ? "Buy" : "Sell"}.`, money: null };

  const multiple = reward / risk;
  // Rounded down on purpose: 1.49 must not read as a passing 1.5.
  const shown = (Math.floor(multiple * 10) / 10).toFixed(1);
  const riskDollars = equity !== null ? equity * (riskPct / 100) : null;
  const money = riskDollars !== null ? `Risk about ${dollars(riskDollars)} · Target about ${dollars(riskDollars * multiple)}` : null;

  return multiple >= GOOD_REWARD_MULTIPLE
    ? { tone: "good", message: `✅ Good: reward is ${shown}× your risk.`, money }
    : { tone: "warning", message: `⚠ Reward is only ${shown}× your risk. Move your target further away. Aim for at least ${GOOD_REWARD_MULTIPLE}×.`, money };
}
