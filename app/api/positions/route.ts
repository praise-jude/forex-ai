import { getEngineMode, manualExecutionAccount } from "@/lib/market/engineMode";
import { getOpenPositions, getSymbolSpecification } from "@/lib/market/metaApiConnection";
import { positionStore } from "@/lib/market/positionStore";
import { predictionStore } from "@/lib/market/predictionStore";
import { candleStore } from "@/lib/market/candleStore";
import { evaluateSpecificDirection } from "@/lib/market/signalEngine";
import { tradeJournal } from "@/lib/market/tradeJournal";
import { assessPositionRisk, assessSetupValidity } from "@/lib/market/positionRiskNarration";
import type { PositionRiskAssessment, SetupValidity } from "@/lib/market/types";

export const runtime = "nodejs";

function dayKeyFor(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

// Reports on whichever account a manual Buy/Sell click would currently target -- the
// same account resolution executionEngine and the execute route use -- so what's shown
// here always matches what a click on this page would actually affect.
export async function GET() {
  const accountKey = manualExecutionAccount(getEngineMode());
  const rawPositions = getOpenPositions(accountKey);

  // Enriches each position with when THIS app placed it, for the chart's entry->target
  // path (see PriceChart.tsx). A position opened directly on the broker outside the app
  // (confirmed a real occurrence -- see tradesToday's own doc comment) has no matching
  // record here, so it simply gets no openedAt and the chart draws no path for it.
  const filledByBrokerPositionId = new Map(
    positionStore
      .all()
      .filter((trade) => trade.status === "filled" && trade.brokerPositionId && trade.filledAt !== undefined)
      .map((trade) => [trade.brokerPositionId as string, trade.filledAt as number])
  );
  // Same real getSymbolSpecification read positionManager.ts's own partial-close volume
  // rounding already uses (a cheap local cache read, not a network call) -- lets the
  // client show a real dollar risk/reward on the Adjust panel's SL/TP fields. Undefined
  // only if the spec genuinely isn't available yet, never guessed.
  const positions = rawPositions.map((position) => {
    const openedAt = filledByBrokerPositionId.get(position.id);
    const contractSize = getSymbolSpecification(position.pair, accountKey)?.contractSize;
    return { ...position, ...(openedAt !== undefined ? { openedAt } : {}), ...(contractSize !== undefined ? { contractSize } : {}) };
  });

  // Always the FRESH, current read -- unlike metaApiConnection.ts's own position-risk
  // wiring (which only emits on a real level change, to keep voice/push notifications
  // from repeating), this passive display has no reason to hide an unchanged "caution"
  // from someone looking at the dashboard right now. Only ever populated for "live"
  // (predictionStore.ts's own regime/trends reads come from the live candle stream --
  // demo positions show no risk read, same "no second signal engine" boundary as the
  // rest of this app's demo-account handling).
  const risk: Record<string, PositionRiskAssessment> = {};
  if (accountKey === "live") {
    for (const position of positions) {
      const prediction = predictionStore.get(position.pair, "15m", "smc");
      if (!prediction) continue;

      // A second, more precise read alongside the HTF-based assessment above -- see
      // assessSetupValidity's own doc comment. Only possible for a position this app
      // itself placed (needs the original timeframe to re-check the right series).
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
  }

  return Response.json({
    account: accountKey,
    positions,
    risk,
    tradesToday: positionStore.tradesOnDay(dayKeyFor(Date.now()), accountKey).length,
  });
}
