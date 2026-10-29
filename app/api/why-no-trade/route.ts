import { computeTradingReadiness } from "@/lib/market/tradingReadiness";

export const runtime = "nodejs";

// Backs the dashboard's (and forex-ai-mobile's) "Why no trade?" button: the same plain-
// language readiness checklist the session-open Telegram message sends, plus each pair's
// latest per-engine reason and the last few autopilot attempts. Read-only, in-memory.
export async function GET() {
  return Response.json(computeTradingReadiness(), { headers: { "Cache-Control": "no-store" } });
}
