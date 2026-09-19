import { PAIRS, type Pair, type Timeframe } from "@/lib/market/types";
import { startAnalysisJob } from "@/lib/market/pairAnalysisJob";

export const runtime = "nodejs";

// Every timeframe "Check a pair" can run its real, on-demand SMC/Range evaluation
// against -- deliberately a SEPARATE, wider list from metaApiConnection.ts's own
// SIGNAL_TIMEFRAMES (15m/30m/1h only), which gates the always-on LIVE per-candle
// subscription loop and must never grow (see its own doc comment: a 2026-09-01
// production incident, a real MetaApi subscription-downgrade storm, is what got
// 4h/1d's live streaming removed from that set in the first place -- see
// higherTimeframeRefresh.ts). 4h/1d are safe to add HERE specifically because this
// route never opens a new subscription: it reads candleStore's already-populated 4h/1d
// data (kept fresh by higherTimeframeRefresh.ts's periodic REST polling, the same data
// every D1/H4 trend-context display already relies on), triggered once per operator
// click, not a persistent stream. Operator request, 2026-09-19.
const ANALYZABLE_TIMEFRAMES: Timeframe[] = ["15m", "30m", "1h", "4h", "1d"];

function isPair(value: unknown): value is Pair {
  return typeof value === "string" && PAIRS.includes(value as Pair);
}

function isAnalyzableTimeframe(value: unknown): value is Timeframe {
  return typeof value === "string" && ANALYZABLE_TIMEFRAMES.includes(value as Timeframe);
}

/**
 * Starts a real, multi-stage "Check a Pair" analysis job (see pairAnalysisJob.ts) and
 * returns immediately with its id -- the client polls GET /api/signals/analyze/[jobId]
 * to watch it progress through real stages. Read-only end-to-end: never publishes,
 * journals, or executes anything (see pairAnalysisJob.ts's own doc comment on the Auto
 * Pilot boundary). The existing single-shot GET /api/signals/evaluate is unchanged and
 * still used anywhere it already is.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { pair?: unknown; timeframe?: unknown } | null;
  if (!isPair(body?.pair)) {
    return Response.json({ error: "invalid_pair", message: `pair must be one of ${PAIRS.join(", ")}` }, { status: 400 });
  }
  if (!isAnalyzableTimeframe(body?.timeframe)) {
    return Response.json({ error: "invalid_timeframe", message: `timeframe must be one of ${ANALYZABLE_TIMEFRAMES.join(", ")}` }, { status: 400 });
  }

  const job = startAnalysisJob(body.pair, body.timeframe);
  return Response.json({ jobId: job.id });
}
