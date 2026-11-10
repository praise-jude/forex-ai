import { isKillzone } from "./sessions";
import { sendNotification } from "./pushNotifier";
import { isEngineOn } from "./signalVisibility";
import { computeTradingReadiness, londonWindowOpen, readinessChecklistText } from "./tradingReadiness";

// How often the killzone boundary is re-checked. Session windows only ever change on a
// clock-hour boundary (see sessions.ts's LONDON/NEW_YORK configs), so this only needs to
// be frequent enough that the announcement lands within a minute or two of the real
// transition -- no reason to poll every few seconds the way a price-driven check would.
const POLL_INTERVAL_MS = 60 * 1000;

interface SessionAlertState {
  started: boolean;
  /** Undefined until the first check ever runs -- deliberately distinct from a real
   * true/false, so that first check only RECORDS the current state instead of treating
   * "unknown -> known" as a transition worth announcing. Without this, every restart/
   * redeploy would fire a spurious "killzone opened!" notification the moment the
   * process boots mid-killzone, same class of bug engineMode.ts's own restart handling
   * is built to avoid. */
  lastIsKillzone: boolean | undefined;
}

const globalKey = Symbol.for("forex-ai.sessionAlerts");
type GlobalWithState = typeof globalThis & { [globalKey]?: SessionAlertState };
const g = globalThis as GlobalWithState;
const state: SessionAlertState = g[globalKey] ?? (g[globalKey] = { started: false, lastIsKillzone: undefined });

/**
 * Purely informational -- narrates when the London/NY killzone gate (see sessions.ts)
 * opens or closes, the exact real-world confusion point from today's "why is nothing
 * firing" conversations. Never touches execution: this only ever calls sendNotification,
 * the same one-way narration channel autoExecutionListener.ts's signal_blocked category
 * already uses. Deliberately collapses London/NY into a single "killzone" on/off signal
 * rather than announcing each session by name -- from the operator's own "will trades
 * fire" perspective the two are interchangeable (both allow FX/gold entries equally),
 * so a London->NY handoff isn't actually new information worth a separate ping.
 */
function checkSessionTransition(): void {
  const now = Date.now();
  // With SMC off the only trading window is the London breakout's (2026-11-09: this still
  // announced SMC's killzone and "your FX and gold pairs" after both were gone).
  const smc = isEngineOn("smc");
  const nowKillzone = smc ? isKillzone(now) : londonWindowOpen(now);
  const wasKillzone = state.lastIsKillzone;
  state.lastIsKillzone = nowKillzone;

  if (wasKillzone === undefined || wasKillzone === nowKillzone) return;

  if (nowKillzone) {
    // Ready-to-trade checklist at every session open (2026-10-29: the autopilot sat on
    // ANALYSIS through a whole London session and nobody knew). Leads with what's wrong.
    const readiness = computeTradingReadiness();
    void sendNotification({
      category: "session_alert",
      title: readiness.ready ? "JUDE AI — Session open: ready to trade ✅" : "JUDE AI — Session open: NOT ready to trade ❌",
      body: `${smc ? "London/New York hours just opened -- SMC is watching your pairs." : "The London breakout window just opened (until 11:00 UTC, noon Nigeria time)."}\n${readinessChecklistText(readiness)}`,
    });
  } else {
    void sendNotification({
      category: "session_alert",
      title: smc ? "JUDE AI — Killzone closed" : "JUDE AI — London window closed",
      body: smc
        ? "Today's killzone window just closed -- SMC won't fire new signals until it reopens."
        : "The London breakout window just closed -- no new autopilot trades until 8am Nigeria time on the next weekday. The London check-in follows shortly.",
    });
  }
}

export function startSessionAlerts(): void {
  if (state.started) return;
  state.started = true;
  checkSessionTransition(); // establishes the baseline silently, see lastIsKillzone's own doc comment
  setInterval(checkSessionTransition, POLL_INTERVAL_MS);
}

/** Only used by tests -- resets back to the fresh-boot default between test cases. */
export function resetSessionAlertsForTests(): void {
  state.started = false;
  state.lastIsKillzone = undefined;
}

/** Exported for the /api/session-status route (the dashboard voice) -- the exact same window
 * this module's own interval announces: SMC's killzone while SMC is on, else the London
 * breakout window (2026-11-10: the voice still spoke SMC's killzone after it was off). */
export function currentKillzoneStatus(): { isKillzone: boolean } {
  const now = Date.now();
  return { isKillzone: isEngineOn("smc") ? isKillzone(now) : londonWindowOpen(now) };
}
