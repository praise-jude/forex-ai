import type { PositionRiskAssessment } from "./types";

/**
 * The light on an open trade (operator request 2026-11-01): blinking green while it's a
 * good trade, STOP when it has gone bad. Mirrored in forex-ai-mobile's lib/market/tradeLight.ts.
 *
 * STOP is kept for the two strongest reads: the whole market has turned against the trade,
 * or a real opposite signal has qualified. A setup merely ceasing to qualify is only WATCH,
 * because SMC setups are exact at entry and stop qualifying on many healthy trades, and a
 * STOP there would push the operator to close winners early. Display only: it never closes
 * or changes a trade.
 */

export type TradeLightState = "good" | "watch" | "stop";

export interface TradeLight {
  state: TradeLightState;
  label: string;
  detail: string;
}

export function tradeLight(risk: Pick<PositionRiskAssessment, "level" | "reason" | "setup">): TradeLight {
  const opposingSignal = risk.setup?.opposingSignal === true;
  if (risk.level === "warning" || opposingSignal) {
    const reason = risk.level === "warning" ? risk.reason : (risk.setup?.reason ?? risk.reason);
    return { state: "stop", label: "🛑 STOP: BAD TRADE", detail: `${reason} Check this trade now. Closing it is your decision.` };
  }

  const weakSetup = risk.setup?.status === "invalidated" || risk.setup?.status === "weakened";
  if (risk.level === "caution" || weakSetup) {
    return { state: "watch", label: "⚠ WATCH THIS TRADE", detail: risk.level === "caution" ? risk.reason : (risk.setup?.reason ?? risk.reason) };
  }

  return { state: "good", label: "GOOD TRADE", detail: "The market still backs this trade. It can still lose, so keep your stop loss." };
}
