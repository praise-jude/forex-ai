import { eventBus } from "./eventBus";
import { predictionStore } from "./predictionStore";
import { getExecutionPolicy } from "./executionPolicy";
import { selectManualIdeas, type ManualIdea } from "./manualIdeas";
import { sendNotification } from "./pushNotifier";

/**
 * Rings the operator's phone when a new manual trade idea appears -- an SMC setup scoring
 * from the Manual-ideas floor up to just under the autopilot's own floor, which the
 * autopilot deliberately won't take (operator request 2026-10-29: "once auto pilot give
 * me manual trade let the app ring a tune on my phone"). Uses the same selectManualIdeas
 * the dashboard's Manual ideas box shows, so the alert and the box always agree. Sent on
 * its own Android channel with its own sound (forex-ai-mobile's "manual-ideas" channel).
 * Purely a notification -- never places anything.
 */

// One alert per pair+direction per window, so a setup that keeps re-qualifying on every
// candle close doesn't ring the phone every 15 minutes.
export const MANUAL_IDEA_ALERT_COOLDOWN_MS = 30 * 60_000;
// Right after a restart every current idea would look "new" at once; record them silently
// for this long instead of ringing for setups the operator may already have seen.
const STARTUP_QUIET_MS = 2 * 60_000;

export const MANUAL_IDEA_SOUND = "manual_idea.wav";
export const MANUAL_IDEA_CHANNEL = "manual-ideas";

const keyOf = (idea: ManualIdea) => `${idea.pair}:${idea.direction}`;

/** Pure: which ideas deserve an alert now, given when each pair+direction last rang. */
export function ideasToAlert(ideas: ManualIdea[], lastSentAt: ReadonlyMap<string, number>, now: number): ManualIdea[] {
  return ideas.filter((idea) => now - (lastSentAt.get(keyOf(idea)) ?? -Infinity) >= MANUAL_IDEA_ALERT_COOLDOWN_MS);
}

export function manualIdeaMessage(idea: ManualIdea, autopilotFloor: number): { title: string; body: string } {
  const side = idea.direction === "long" ? "BUY" : "SELL";
  return {
    // Addressed to the operator by name, matching the app's spoken "Jude, place a trade!" tone.
    title: `✋ Jude, place a trade: ${side} ${idea.pair} · ${idea.confidence}%`,
    body:
      `Below the autopilot's ${autopilotFloor}% floor, so it's yours to decide (${idea.timeframe}). ` +
      "Open the app → Manual ideas → Load in Manual trade → Explain on chart. Low confidence — always keep the stop loss.",
  };
}

const globalKey = Symbol.for("forex-ai.manualIdeaAlerts");
type State = { started: boolean; startedAt: number; lastSentAt: Map<string, number> };
type GlobalWithState = typeof globalThis & { [globalKey]?: State };
const g = globalThis as GlobalWithState;
const state: State = g[globalKey] ?? (g[globalKey] = { started: false, startedAt: 0, lastSentAt: new Map() });

function checkForNewIdeas(): void {
  const floor = getExecutionPolicy().watchMinConfidence;
  const now = Date.now();
  const fresh = ideasToAlert(selectManualIdeas(predictionStore.all(), floor), state.lastSentAt, now);
  const quiet = now - state.startedAt < STARTUP_QUIET_MS;
  for (const idea of fresh) {
    state.lastSentAt.set(keyOf(idea), now);
    if (quiet) continue;
    const { title, body } = manualIdeaMessage(idea, floor);
    void sendNotification({
      category: "manual_idea",
      title,
      body,
      data: { type: "manual_idea", pair: idea.pair, direction: idea.direction },
      sound: MANUAL_IDEA_SOUND,
      channelId: MANUAL_IDEA_CHANNEL,
    });
  }
}

/** Called once from bootstrap.ts. Re-checks on every SMC prediction (i.e. each candle close). */
export function startManualIdeaAlerts(): void {
  if (state.started) return;
  state.started = true;
  state.startedAt = Date.now();
  eventBus.subscribe((event) => {
    if (event.type === "prediction" && event.source === "smc") checkForNewIdeas();
  });
}
