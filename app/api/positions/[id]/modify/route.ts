import { getEngineMode, manualExecutionAccount } from "@/lib/market/engineMode";
import { getOpenPositions, modifyPosition } from "@/lib/market/metaApiConnection";
import { isTrailingArmed } from "@/lib/market/positionManager";
import { positionStore } from "@/lib/market/positionStore";

export const runtime = "nodejs";

interface ModifyRequestBody {
  stopLoss?: number;
  takeProfit?: number;
}

/**
 * Lets the operator hand-adjust an already-OPEN position's stop-loss and/or take-profit
 * -- real operator request: "adjust my position on trade" while it's running, not just
 * at entry (ManualTradeWidget's own SL/TP fields only ever apply before Place Buy/Sell).
 * Whichever field is omitted keeps its current live value unchanged (see
 * modifyPosition's own doc comment on why both are always explicitly re-passed rather
 * than relying on omitted-field behavior at the SDK/broker boundary) -- this route never
 * clears a level to "none", only moves it. Same account resolution as
 * /api/positions/[id]/close -- targets exactly whichever account a manual Buy/Sell click
 * would currently target.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await request.json().catch(() => null)) as ModifyRequestBody | null;

  const hasStopLoss = typeof body?.stopLoss === "number" && Number.isFinite(body.stopLoss);
  const hasTakeProfit = typeof body?.takeProfit === "number" && Number.isFinite(body.takeProfit);
  if (!hasStopLoss && !hasTakeProfit) {
    return Response.json({ error: "stopLoss and/or takeProfit must be provided as finite numbers" }, { status: 400 });
  }

  const accountKey = manualExecutionAccount(getEngineMode());
  const position = getOpenPositions(accountKey).find((p) => p.id === id);
  if (!position) {
    return Response.json({ error: `no open position ${id} found on ${accountKey}` }, { status: 400 });
  }

  const newStopLoss = hasStopLoss ? body!.stopLoss : position.stopLoss;
  const newTakeProfit = hasTakeProfit ? body!.takeProfit : position.takeProfit;

  // Same directional sanity check buildManualSignal.ts applies at entry -- a stop/target
  // on the wrong side of the current price is never valid, whether set at placement or
  // adjusted mid-trade.
  const isLong = position.direction === "long";
  if (newStopLoss !== undefined) {
    const stopOnWrongSide = isLong ? newStopLoss >= position.currentPrice : newStopLoss <= position.currentPrice;
    if (stopOnWrongSide) {
      return Response.json(
        { error: `stopLoss must be ${isLong ? "below" : "above"} the current price (${position.currentPrice}) for a ${isLong ? "long" : "short"}` },
        { status: 400 }
      );
    }
  }
  if (newTakeProfit !== undefined) {
    const targetOnWrongSide = isLong ? newTakeProfit <= position.currentPrice : newTakeProfit >= position.currentPrice;
    if (targetOnWrongSide) {
      return Response.json(
        { error: `takeProfit must be ${isLong ? "above" : "below"} the current price (${position.currentPrice}) for a ${isLong ? "long" : "short"}` },
        { status: 400 }
      );
    }
  }

  const result = await modifyPosition(id, { stopLoss: newStopLoss, takeProfit: newTakeProfit }, accountKey);
  if (result.success) {
    // Keeps positionManager.ts's own R-multiple/break-even/trailing-arm math (and the
    // eventual closed-trade journal entry, see recordJournalOutcome) reading the REAL,
    // just-adjusted risk from here on -- no-ops harmlessly if this position wasn't
    // placed by this app (nothing to update, see positionStore.updateLevels's own doc
    // comment).
    positionStore.updateLevels(id, accountKey, { stopLoss: newStopLoss, takeProfit: newTakeProfit });
  }

  return Response.json({
    account: accountKey,
    stopLoss: newStopLoss,
    takeProfit: newTakeProfit,
    trailingArmed: isTrailingArmed(accountKey, id),
    ...result,
  });
}
