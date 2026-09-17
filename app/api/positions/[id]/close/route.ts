import { getEngineMode, manualExecutionAccount } from "@/lib/market/engineMode";
import { closePosition } from "@/lib/market/metaApiConnection";

export const runtime = "nodejs";

// Same account resolution as GET /api/positions and /api/positions/close-all -- closes
// exactly whichever account a manual Buy/Sell click would currently target. Deliberately
// separate from close-all: an operator watching a single winning position wants to bank
// that one trade's profit right now, not close everything else open alongside it. This
// is a destructive action (closes a real, currently-open position) -- the UI gates it
// behind its own confirmation, matching EmergencyStopControl.tsx's existing precedent
// for close-all.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const accountKey = manualExecutionAccount(getEngineMode());
  const result = await closePosition(id, accountKey);
  return Response.json({ account: accountKey, ...result });
}
