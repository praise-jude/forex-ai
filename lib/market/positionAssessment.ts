import { candleStore } from "./candleStore";
import { BREAKOUT_SIGNAL_ID_PREFIX } from "./strategies/candidates";
import { assessPositionRisk, assessSetupValidity } from "./positionRiskNarration";
import { positionStore } from "./positionStore";
import { predictionStore } from "./predictionStore";
import { evaluateSpecificDirection } from "./signalEngine";
import { tradeJournal } from "./tradeJournal";
import type { OpenPosition, PositionRiskAssessment, SetupValidity } from "./types";

/**
 * Always the FRESH, current read, for the dashboard and JUDE. Unlike metaApiConnection.ts's
 * own position-risk wiring (which only emits on a real level change, to keep voice/push
 * notifications from repeating), a passive display has no reason to hide an unchanged
 * "caution". Live account only: predictionStore's regime/trend reads come from the live
 * candle stream, so demo positions get no read, the same "no second signal engine" boundary
 * as the rest of this app's demo-account handling.
 */
export function assessOpenPositions(positions: Pick<OpenPosition, "id" | "pair" | "direction">[]): Record<string, PositionRiskAssessment> {
  const risk: Record<string, PositionRiskAssessment> = {};
  for (const position of positions) {
    // A breakout trade is judged only by its own stop and target, as tested: SMC's read of it
    // showed "STOP: BAD TRADE" on the London breakout's first live trade (2026-11-05).
    if (positionStore.signalIdForBrokerPosition(position.id)?.startsWith(BREAKOUT_SIGNAL_ID_PREFIX)) continue;
    const prediction = predictionStore.get(position.pair, "15m", "smc");
    if (!prediction) continue;

    // A second, more precise read alongside the HTF-based assessment -- see
    // assessSetupValidity's own doc comment. Only possible for a position this app itself
    // placed (needs the original timeframe to re-check the right series).
    const positionTimeframe = positionStore.timeframeForBrokerPosition(position.id);
    let setup: SetupValidity | null = null;
    if (positionTimeframe) {
      const positionSeries = candleStore.get(position.pair, positionTimeframe).slice(0, -1);
      if (positionSeries.length > 0) {
        const higherTimeframes = {
          h1: candleStore.get(position.pair, "1h"),
          h4: candleStore.get(position.pair, "4h"),
          d1: candleStore.get(position.pair, "1d"),
        };
        const ownEvaluation = evaluateSpecificDirection(positionSeries, position.pair, positionTimeframe, higherTimeframes, position.direction);
        const opposingEvaluation = evaluateSpecificDirection(
          positionSeries,
          position.pair,
          positionTimeframe,
          higherTimeframes,
          position.direction === "long" ? "short" : "long"
        );
        const signalId = positionStore.signalIdForBrokerPosition(position.id);
        const originalConfidence = signalId ? tradeJournal.getPendingContext(signalId)?.confidence : undefined;
        setup = assessSetupValidity(ownEvaluation, opposingEvaluation.status === "signal", originalConfidence);
      }
    }

    risk[position.id] = { ...assessPositionRisk(position.direction, prediction.regime, prediction.trends), setup };
  }
  return risk;
}
