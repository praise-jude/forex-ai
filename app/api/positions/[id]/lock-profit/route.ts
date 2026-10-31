import { getEngineMode, manualExecutionAccount } from "@/lib/market/engineMode";
import { getOpenPositions, modifyPosition } from "@/lib/market/metaApiConnection";
import { lockProfitLevel } from "@/lib/market/profitGuard";

export const runtime = "nodejs";

// "Lock profit" on an open position: moves its stop loss to lock in part of the current
// open profit (lib/market/profitGuard.ts's lockProfitLevel), so the trade can no longer
// turn into a loss. Take profit is left exactly as it was. Same account resolution as
// /api/positions/[id]/modify.
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const accountKey = manualExecutionAccount(getEngineMode());
  const position = getOpenPositions(accountKey).find((p) => p.id === id);
  if (!position) return Response.json({ error: `no open position ${id} found on ${accountKey}` }, { status: 400 });

  const level = lockProfitLevel(position);
  if ("error" in level) return Response.json({ error: level.error }, { status: 400 });

  const result = await modifyPosition(id, { stopLoss: level.stopLoss, takeProfit: position.takeProfit }, accountKey);
  if (!result.success) return Response.json({ error: result.message ?? "the broker refused the new stop loss" }, { status: 502 });
  return Response.json({ ok: true, stopLoss: level.stopLoss });
}
