import { getBeginnerTools, getManualTradesPerDay, isBeginnerTool, isManualTradesPerDay, setBeginnerTool, setManualTradesPerDay } from "@/lib/market/beginnerTools";
import { getAccountInformation } from "@/lib/market/metaApiConnection";
import { positionStore } from "@/lib/market/positionStore";
import { tradeJournal } from "@/lib/market/tradeJournal";
import { buildTradingHabits, type HabitsSnapshot } from "@/lib/market/tradingHabits";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function snapshot(): HabitsSnapshot {
  const habits = buildTradingHabits(tradeJournal.live(), positionStore.all(), Date.now(), getAccountInformation("live")?.equity ?? null, getManualTradesPerDay());
  const tools = getBeginnerTools();
  return { ...habits, warning: tools.stopWarnings ? habits.warning : null, tools };
}

// My habits and the beginner tool switches for the dashboard and forex-ai-mobile
// (tradingHabits.ts, beginnerTools.ts); POST flips one switch or sets the daily plan.
export async function GET() {
  return Response.json(snapshot());
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { tool?: unknown; enabled?: unknown; manualPerDay?: unknown } | null;
  if (body && "manualPerDay" in body) {
    if (!isManualTradesPerDay(body.manualPerDay)) return Response.json({ error: "invalid_request" }, { status: 400 });
    setManualTradesPerDay(body.manualPerDay);
    return Response.json(snapshot());
  }
  if (!isBeginnerTool(body?.tool) || typeof body?.enabled !== "boolean") {
    return Response.json({ error: "invalid_request" }, { status: 400 });
  }
  setBeginnerTool(body.tool, body.enabled);
  return Response.json(snapshot());
}
