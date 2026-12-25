import { getConnectionStatus, forceReconnect, isAccountConfigured } from "./metaApiConnection";
import { isLiveAccountPaused } from "./livePause";
import { sendNotification } from "./pushNotifier";
import { isMarketClosed } from "./marketHours";
import { isThinMarketHoliday } from "./thinHoliday";
import { priceStore } from "./priceStore";
import type { AccountKey, Pair } from "./types";

const POLL_INTERVAL_MS = 30_000;
// Long enough that ordinary transient reconnects (self-resolve within seconds, per
// every occurrence observed in production tonight) never trigger this -- short enough
// that a genuinely stuck connection (the SDK-level resync loop that has needed a manual
// `railway redeploy` several times) gets a real chance at automatic recovery instead of
// silently sitting broken until a human happens to notice.
const STUCK_THRESHOLD_MS = 3 * 60 * 1000;
// After this many escalations in a row without ever seeing a genuinely live tick in
// between, a soft forceReconnect clearly isn't fixing it (whether it throws outright, or
// "succeeds" but the connection goes bad again within another STUCK_THRESHOLD_MS) --
// escalate to restarting the whole process instead of retrying the same fix forever.
// Railway restarts a crashed service automatically, so this automates the one thing that
// has reliably fixed a truly stuck connection tonight: a full manual redeploy.
const MAX_SOFT_ATTEMPTS = 2;

/**
 * A real gap (2026-11-04, during London): a MetaApi rate-limit storm froze GBP/USD and
 * EUR/USD quotes for 8+ minutes while the connection still reported "live", so nothing
 * here reacted. These two majors tick every few seconds whenever their market is open, so
 * both going quiet for FROZEN_PRICE_MS means the feed is stuck, not the market.
 */
export const FROZEN_PRICE_MS = 120_000;
const FROZEN_WATCH_PAIRS: Pair[] = ["GBP/USD", "EUR/USD"];

/** Pure. True when every watched pair's market is open and its last tick is older than FROZEN_PRICE_MS. */
export function arePricesFrozen(lastTickAt: (pair: Pair) => number | undefined, now: number): boolean {
  // Holiday quotes are thin or paused at the broker: quiet is not frozen, and must never lead to reconnects or a restart.
  if (isThinMarketHoliday(now)) return false;
  return FROZEN_WATCH_PAIRS.every((pair) => {
    if (isMarketClosed(pair, now)) return false;
    const last = lastTickAt(pair);
    return last !== undefined && now - last > FROZEN_PRICE_MS;
  });
}

/** For the system alerts: whether live prices are frozen right now. */
export function livePricesFrozen(now = Date.now()): boolean {
  return arePricesFrozen((pair) => priceStore.get(pair)?.time, now);
}

const globalKey = Symbol.for("forex-ai.connectionWatchdog");
type GlobalWithState = typeof globalThis & {
  [globalKey]?: { unhealthySince: Map<AccountKey, number>; consecutiveEscalations: Map<AccountKey, number>; started: boolean };
};
const g = globalThis as GlobalWithState;
const state = g[globalKey] ?? (g[globalKey] = { unhealthySince: new Map(), consecutiveEscalations: new Map(), started: false });

/** Used by tests to reset the module-level escalation state between cases. */
export function resetConnectionWatchdogForTests(): void {
  state.unhealthySince.clear();
  state.consecutiveEscalations.clear();
}

/** Exported for tests -- exercises exactly one poll tick's worth of escalation logic. */
export async function checkOnce(accountKey: AccountKey): Promise<void> {
  const { status: reported } = getConnectionStatus(accountKey);
  const frozen = accountKey === "live" && reported === "live" && livePricesFrozen();
  const status = frozen ? "frozen" : reported;
  if (status === "live") {
    state.unhealthySince.delete(accountKey);
    // A real, observed "live" tick is the only thing that counts as genuine recovery --
    // resets the escalation count so a later, unrelated stuck episode gets its own full
    // set of soft attempts rather than inheriting an old failure streak.
    state.consecutiveEscalations.delete(accountKey);
    return;
  }

  const since = state.unhealthySince.get(accountKey);
  if (since === undefined) {
    state.unhealthySince.set(accountKey, Date.now());
    // Fired immediately (this poll tick), not after STUCK_THRESHOLD_MS -- the later
    // escalation notifications below exist to report on *automatic recovery attempts*,
    // which only makes sense once several minutes have passed. But a real incident
    // (2026-09-17: the live account's broker session dropped for over an hour) showed
    // the operator only discovered a live disconnect by chance, well after auto-trading
    // had gone quiet -- they need to know it happened at all, right away, independent of
    // whether the automatic recovery below ever kicks in or succeeds. Scoped to
    // "disconnected" only (not "reconnecting", which is usually a brief, self-resolving
    // blip the header status dot already covers without needing to alarm anyone).
    if (status === "frozen") {
      void sendNotification({
        category: "connection_alert",
        title: "JUDE AI — Prices frozen",
        body: "MetaApi says it's connected, but no new prices have arrived for 2 minutes, so autopilot can't see the market. Reconnecting automatically.",
      });
    }
    if (status === "disconnected") {
      void sendNotification({
        category: "connection_alert",
        title: `JUDE AI — ${accountKey.toUpperCase()} disconnected`,
        body:
          accountKey === "live"
            ? "The MT5 connection just dropped, so auto-trading is paused. If a signal looks worth taking, you can place it manually in your MT5 app/Deriv web trader using the entry/SL/TP shown."
            : "The DEMO MT5 connection just dropped -- demo auto-trading is paused until it reconnects.",
      });
    }
    return;
  }
  if (Date.now() - since < STUCK_THRESHOLD_MS) return;

  // Cleared immediately, before the reconnect attempt even starts -- forceReconnect
  // itself can take a while, and this must not re-trigger on every subsequent tick
  // while one is already in flight.
  state.unhealthySince.delete(accountKey);
  const attempt = (state.consecutiveEscalations.get(accountKey) ?? 0) + 1;
  state.consecutiveEscalations.set(accountKey, attempt);
  console.error(`[market] ${accountKey} connection unhealthy for over ${STUCK_THRESHOLD_MS / 1000}s -- escalation attempt ${attempt}`);

  if (attempt > MAX_SOFT_ATTEMPTS) {
    console.error(
      `[market] ${accountKey} still unhealthy after ${MAX_SOFT_ATTEMPTS} soft reconnect attempts -- restarting the process for a clean slate`
    );
    await sendNotification({
      category: "connection_alert",
      title: "JUDE AI — restarting to clear a stuck connection",
      body: `The ${accountKey} connection stayed broken through ${MAX_SOFT_ATTEMPTS} automatic reconnect attempts, so the app is restarting itself for a clean slate. It should be back within a minute or two.`,
    });
    process.exit(1);
    // Unreachable in production (process.exit terminates immediately), but process.exit
    // is not guaranteed synchronous and is stubbed out in tests -- an explicit return
    // ensures this tick never falls through into attempting forceReconnect anyway.
    return;
  }

  try {
    await forceReconnect(accountKey);
    console.log(`[market] ${accountKey} forced reconnect succeeded (attempt ${attempt})`);
  } catch (error) {
    console.error(`[market] ${accountKey} forced reconnect failed (attempt ${attempt}):`, error);
    void sendNotification({
      category: "connection_alert",
      title: `JUDE AI — ${accountKey.toUpperCase()} reconnect failed`,
      body:
        attempt < MAX_SOFT_ATTEMPTS
          ? `Attempt ${attempt} failed. Will try again, then restart automatically if it's still stuck.`
          : `Attempt ${attempt} failed. The app will restart itself automatically if this happens once more.`,
    });
  }
}

/**
 * Called once from bootstrap.ts. The self-healing counterpart to connectionWatcher.ts
 * (which only ever notifies on a status transition, never acts) -- this one actually
 * intervenes once a connection has been stuck unhealthy long enough that it's very
 * unlikely to recover on its own. Covers "live" always, "demo" only when configured,
 * same posture as bootstrap.ts's own account-configured checks elsewhere.
 */
export function startConnectionWatchdog(): void {
  if (state.started) return;
  state.started = true;
  setInterval(() => {
    // Skipped while the operator has intentionally stopped the live account (see
    // livePause.ts) -- otherwise a deliberately-stopped account reads as "stuck" and this
    // escalates to restarting the whole process every few minutes, forever.
    if (!isLiveAccountPaused()) void checkOnce("live");
    if (isAccountConfigured("demo")) void checkOnce("demo");
  }, POLL_INTERVAL_MS);
}
