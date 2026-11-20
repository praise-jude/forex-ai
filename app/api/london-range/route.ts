import { candleStore } from "@/lib/market/candleStore";
import { loadExecutionConfig } from "@/lib/market/executionConfig";
import { londonPlan, londonRange } from "@/lib/market/londonRange";
import { londonVerdict } from "@/lib/market/londonVerdict";
import { getAccountInformation, getSymbolSpecification } from "@/lib/market/metaApiConnection";
import { computeLotSize, minLotRiskUsd } from "@/lib/market/positionSizing";
import { positionStore } from "@/lib/market/positionStore";
import { priceStore } from "@/lib/market/priceStore";
import { BREAKOUT_SIGNAL_ID_PREFIX } from "@/lib/market/strategies/candidates";
import { PAIRS, type Pair, type Signal } from "@/lib/market/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

// The London breakout card for the dashboard and forex-ai-mobile (londonRange.ts): each pair's
// Asian range, whether it has broken, whether the autopilot already took that break, and the
// tested plan from the current price, sized the way the autopilot sizes a breakout.
export async function GET() {
  const now = Date.now();
  const config = loadExecutionConfig("live");
  const equity = getAccountInformation("live")?.equity ?? null;
  const pairs = PAIRS.map((pair: Pair) => {
    const candles = candleStore.get(pair, "15m");
    const range = londonRange(candles, now);
    const quote = priceStore.get(pair);
    const autopilotTook = positionStore
      .all()
      .some((t) => t.pair === pair && t.signalId.startsWith(BREAKOUT_SIGNAL_ID_PREFIX) && t.status === "filled" && utcDay(t.attemptedAt) === utcDay(now));
    const price = quote ? (range.status === "broke_up" ? quote.ask : quote.bid) : null;
    const plan = price === null ? null : londonPlan(range, price, config.londonStopMultiple);
    const spec = getSymbolSpecification(pair, "live");
    let lots: number | null = null;
    let sizingNote: string | null = null;
    // When the plan is too big for the account: the broker minimum it would take, and what
    // that risks -- the card still offers it, behind a warning (operator request 2026-11-05).
    let minLot: { lots: number; riskUsd: number; riskPct: number } | null = null;
    if (plan && spec && equity !== null) {
      const sized = computeLotSize({ ...plan, pair } as Signal, equity, config.riskPerTradePct, spec, undefined, false, config.autopilotMinLotMaxRiskPct);
      if ("skipped" in sized) {
        sizingNote = sized.reason;
        const riskUsd = minLotRiskUsd({ ...plan, pair }, spec);
        if (riskUsd !== null) minLot = { lots: spec.volumeMin, riskUsd, riskPct: (riskUsd / equity) * 100 };
      } else lots = sized.lots;
    }
    // The price the backtest entered at: the close of the bar that first broke the range.
    const testedEntry = range.breakoutAt === null ? null : (candles.find((c) => c.time === range.breakoutAt)?.close ?? null);
    const verdict = londonVerdict({ now, status: range.status, autopilotTook, plan, testedEntry, lastCandleAt: candles[candles.length - 1]?.time ?? null, sizingNote, minLot });
    return { pair, ...range, autopilotTook, plan, lots, sizingNote, minLot, verdict };
  });
  return Response.json({ asOf: now, riskPct: config.riskPerTradePct, stopMultiple: config.londonStopMultiple, pairs });
}
