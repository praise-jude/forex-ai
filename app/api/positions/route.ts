import { getEngineMode, manualExecutionAccount } from "@/lib/market/engineMode";
import { getOpenPositions, getSymbolSpecification } from "@/lib/market/metaApiConnection";
import { positionStore } from "@/lib/market/positionStore";
import { assessOpenPositions } from "@/lib/market/positionAssessment";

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
    // Who placed it, for the dashboards' exit reminder (2026-11-05). "outside" = straight in MT5.
    const signalId = positionStore.signalIdForBrokerPosition(position.id);
    const placedBy = signalId === undefined ? "outside" : signalId.startsWith("manual-") ? "manual" : "autopilot";
    return { ...position, placedBy, ...(openedAt !== undefined ? { openedAt } : {}), ...(contractSize !== undefined ? { contractSize } : {}) };
  });

  const risk = accountKey === "live" ? assessOpenPositions(positions) : {};

  return Response.json({
    account: accountKey,
    positions,
    risk,
    tradesToday: positionStore.tradesOnDay(dayKeyFor(Date.now()), accountKey).length,
  });
}
