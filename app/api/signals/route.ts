import { PAIRS } from "@/lib/market/types";
import { priceStore } from "@/lib/market/priceStore";
import { signalStore } from "@/lib/market/signalStore";
import { positionStore } from "@/lib/market/positionStore";
import { predictionStore } from "@/lib/market/predictionStore";
import { allBlockedOutcomes } from "@/lib/market/blockedOutcomeStore";
import { isEngineOn, isFromDisabledEngine } from "@/lib/market/signalVisibility";

export const runtime = "nodejs";

export async function GET() {
  const watchlist = PAIRS.map((pair) => {
    const price = priceStore.get(pair);
    return {
      pair,
      bid: price?.bid ?? null,
      ask: price?.ask ?? null,
      time: price?.time ?? null,
    };
  });

  return Response.json({
    asOf: Date.now(),
    watchlist,
    // Both the web dashboard and forex-ai-mobile load their signal lists from here.
    signals: signalStore.all().filter((s) => !isFromDisabledEngine(s)),
    executedTrades: positionStore.all(),
    predictions: predictionStore.all().filter((p) => !isFromDisabledEngine(p)),
    blockedOutcomes: allBlockedOutcomes(),
    // False while SMC is switched off (signalVisibility.ts's isEngineOn): the dashboard and
    // forex-ai-mobile then hide their SMC-only panels instead of showing empty readings.
    smcOn: isEngineOn("smc"),
  });
}
