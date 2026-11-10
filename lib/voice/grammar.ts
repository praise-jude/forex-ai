import type { ExecuteResponse } from "../market/executionClient";
import { formatPrice } from "../market/format";
import { describeNoTradeReason } from "../market/noTradeReason";
import { predictionHeadline } from "../market/predictionLabel";
import type { Pair, PositionRiskLevel, PredictionUpdate, Signal, Timeframe } from "../market/types";

// Friendlier spoken names for the current PAIRS list (lib/market/types.ts) -- spells out
// ticker-style pairs letter by letter so TTS engines don't mangle "EURUSD" as a word.
const PAIR_SPOKEN_NAMES: Record<Pair, string> = {
  "EUR/USD": "Euro against the US Dollar, E U R U S D",
  "GBP/USD": "British Pound against the US Dollar, G B P U S D",
  "USD/JPY": "US Dollar against the Japanese Yen, U S D J P Y",
  "AUD/USD": "Australian Dollar against the US Dollar, A U D U S D",
  "USD/CAD": "US Dollar against the Canadian Dollar, U S D C A D",
  "XAU/USD": "Gold against the US Dollar",
  "XAG/USD": "Silver against the US Dollar",
  USOIL: "US Crude Oil",
  "BTC/USD": "Bitcoin against the US Dollar, B T C U S D",
  "USD/CHF": "US Dollar against the Swiss Franc, U S D C H F",
  "NZD/USD": "New Zealand Dollar against the US Dollar, N Z D U S D",
  "EUR/JPY": "Euro against the Japanese Yen, E U R J P Y",
  "AUD/JPY": "Australian Dollar against the Japanese Yen, A U D J P Y",
  "ETH/USD": "Ethereum against the US Dollar, E T H U S D",
  VOL75: "Volatility 75 Index",
  "BCH/USD": "Bitcoin Cash against the US Dollar, B C H U S D",
};

// Three independent signal engines (15m/30m/1h, see SIGNAL_TIMEFRAMES in
// metaApiConnection.ts) can now announce for the same pair moments apart -- spoken so a
// listener can tell them apart rather than hearing two unqualified "BUY EURUSD"s in a row.
const TIMEFRAME_SPOKEN: Record<Timeframe, string> = {
  "5m": "5 minute",
  "15m": "15 minute",
  "30m": "30 minute",
  "1h": "1 hour",
  "4h": "4 hour",
  "1d": "daily",
};

/** Ticker form used in the spoken confirmation phrase, e.g. "BTC/USD" -> "BTCUSD". */
function tickerWord(pair: Pair): string {
  return pair.replace("/", "");
}

/** The exact phrase that hard-confirms a trade. A bare affirmative (yes/yeah/yep/yup,
 * see AFFIRMATIVE_WORDS) ALSO hard-confirms (see parseVoiceCommand) -- but, like this
 * phrase, only while a trade is genuinely pending (expectedConfirmPhrase is non-null);
 * with nothing pending, neither means anything. Allowing a bare affirmative is an
 * explicit, user-requested tradeoff of speed for the small added risk of a stray one
 * (TV, background chatter) firing a real order during that window -- previously only
 * this exact phrase could hard-confirm, specifically to rule that out. */
export function buildConfirmPhrase(signal: Signal): string {
  const directionWord = signal.direction === "long" ? "BUY" : "SELL";
  return `CONFIRM ${directionWord} ${tickerWord(signal.pair)}`;
}

/** Short spoken summary of which Signer B (independent confirmation) factors actively
 * support this signal's direction -- e.g. "the EMA trend and Supertrend are confirming
 * the move." Omits factors that are unavailable, neutral, or conflicting rather than
 * mentioning them negatively here -- Signer B's own direction must already agree with
 * SMC's for a signal to have been produced at all (a real conflict holds the trade,
 * see decisionMatrix.ts), so nothing here is ever a disagreement, just factors that
 * weren't decisive. */
function confirmationSummary(signal: Signal): string {
  const supporting: string[] = [];
  if (signal.signerBEmaTrend !== "unavailable" && signal.signerBEmaTrend === (signal.direction === "long" ? "bullish" : "bearish")) {
    supporting.push("the EMA trend");
  }
  if (signal.supertrendTrend !== "unavailable" && signal.supertrendTrend === (signal.direction === "long" ? "up" : "down")) {
    supporting.push("Supertrend");
  }
  if (signal.usdStrengthStatus === "supports") supporting.push("currency strength");
  if (
    signal.rsiDivergence !== "unavailable" &&
    signal.rsiDivergence !== "none" &&
    signal.rsiDivergence === (signal.direction === "long" ? "bullish" : "bearish")
  ) {
    supporting.push("RSI divergence");
  }

  if (supporting.length === 0) return "";
  const list = supporting.length === 1 ? supporting[0] : `${supporting.slice(0, -1).join(", ")} and ${supporting[supporting.length - 1]}`;
  return `${list} ${supporting.length === 1 ? "is" : "are"} confirming the move.`;
}

export function buildSignalAnnouncement(signal: Signal, riskPerTradePct: number): string {
  const directionWord = signal.direction === "long" ? "buy" : "sell";
  const biasWord = signal.direction === "long" ? "bullish" : "bearish";
  return [
    `Hello Jude. I have a potential ${directionWord} opportunity.`,
    `The market is ${PAIR_SPOKEN_NAMES[signal.pair]}, on the ${TIMEFRAME_SPOKEN[signal.timeframe]} timeframe.`,
    // Every fired signal already required D1, H4, and H1 to unanimously agree with this
    // exact direction (signalEngine.ts's own hard trend-agreement gate) -- so this is a
    // real statement of fact about this signal, not a fabricated summary.
    `Daily, 4 hour, and 1 hour bias all agree: ${biasWord}.`,
    `The proposed entry is ${formatPrice(signal.pair, signal.entry)}.`,
    `The stop loss is ${formatPrice(signal.pair, signal.stopLoss)}.`,
    `The take profit is ${formatPrice(signal.pair, signal.takeProfit)}.`,
    `The risk is ${riskPerTradePct} percent.`,
    `The risk to reward ratio is ${signal.riskReward.toFixed(1)}.`,
    confirmationSummary(signal),
    `The AI confidence is ${Math.round(signal.confidence)} percent.`,
    "Would you like me to place this trade?",
  ]
    .filter((part) => part.length > 0)
    .join(" ");
}

/**
 * A short status readout for a prediction-headline change on the currently selected
 * pair -- distinct from buildSignalAnnouncement's full trade pitch, since this fires on
 * *any* headline change (including into NEUTRAL/NO TRADE), not just a new executable
 * signal. Never fabricates a reason -- the no_trade/watch detail comes straight from
 * describeNoTradeReason / the real Signal fields.
 */
export function buildPredictionAnnouncement(update: PredictionUpdate): string {
  const pairName = PAIR_SPOKEN_NAMES[update.pair];
  const timeframeWord = TIMEFRAME_SPOKEN[update.timeframe];

  if (update.evaluation.status === "no_trade") {
    return `Jude, ${pairName} is now no trade on the ${timeframeWord} timeframe. ${describeNoTradeReason(update.evaluation.reason, update.regime)}`;
  }

  const { signal } = update.evaluation;
  if (signal.tier === "watch") {
    const lean = signal.direction === "long" ? "buy" : "sell";
    return `Jude, ${pairName} has moved to neutral on the ${timeframeWord} timeframe -- leaning ${lean} at ${signal.confidence.toFixed(0)} percent, below the execution threshold.`;
  }

  const headline = predictionHeadline(update.evaluation).toLowerCase();
  return `Jude, ${pairName} is now a ${headline} at ${signal.confidence.toFixed(0)} percent confidence on the ${timeframeWord} timeframe.`;
}

function blockedReasonSpeech(code: string, reason: string): string {
  switch (code) {
    case "stale_price":
      return "The market has moved since I gave you the recommendation. I have cancelled the original order. Would you like me to review the updated setup?";
    case "cooldown":
      return "Your trading activity has exceeded your configured risk limit, so I'm not able to place this. " + reason;
    case "daily_loss":
    case "halted":
      return "Autopilot is locked for today -- the daily loss limit has already been reached.";
    case "correlated_exposure":
      return "That would stack a second position betting the same direction as one you already have open, so I skipped it.";
    case "pair_already_open":
      return "The autopilot already has a trade open on this pair, so I skipped it.";
    default:
      return reason;
  }
}

/** Never says "trade placed" unless `result.status === "filled"` -- MetaApi's own
 * confirmation, relayed through the backend, is what triggers that line. */
export function buildResultAnnouncement(signal: Signal, result: ExecuteResponse): string {
  const pairWord = tickerWord(signal.pair);
  const directionWord = signal.direction === "long" ? "buy" : "sell";

  switch (result.status) {
    case "filled": {
      const { trade } = result;
      return [
        "Jude, the trade has been placed successfully.",
        `${pairWord} ${directionWord}.`,
        `Entry price ${formatPrice(signal.pair, trade.filledEntry ?? trade.requestedEntry)}.`,
        `Stop loss ${formatPrice(signal.pair, trade.stopLoss)}.`,
        `Take profit ${formatPrice(signal.pair, trade.takeProfit)}.`,
        `Position size ${trade.requestedLots}.`,
        "I'll monitor the position.",
      ].join(" ");
    }
    case "rejected":
      return `Jude, I could not place the trade. ${result.trade.rejectReason ?? "The broker rejected the order."}`;
    case "blocked":
      return `Jude, I could not place the trade. ${blockedReasonSpeech(result.code, result.reason)}`;
    case "skipped_sizing":
      return `Jude, I could not place the trade. ${result.reason}`;
    case "duplicate":
      return "That trade has already been submitted -- no second order was placed.";
    case "not_found":
      return "That signal has expired. No trade has been placed.";
    case "expired":
      return "That trade proposal expired before it was approved. No trade has been placed.";
    case "confirmation_required":
      return "I couldn't confirm that trade. No trade has been placed.";
    case "network_error":
      return "I couldn't reach the server to place that trade. No trade has been placed.";
    case "timeout":
      return "Jude, the broker is responding slowly. I'm not certain yet whether that trade went through -- check your open positions before trying again.";
  }
}

/** Proactive JUDE AI Trade Guardian announcements -- spoken the moment a cooldown/halt
 * trips (see useVoiceAssistant's risk-status poll), not just reactively when a blocked
 * execution attempt happens to surface the same code (see blockedReasonSpeech above). */
export function buildCooldownAnnouncement(maxConsecutiveLosses: number, cooldownMinutes: number): string {
  return `Jude, pause. Your trading activity has exceeded your configured risk limit -- ${maxConsecutiveLosses} losses in a row. No new trade will be allowed for ${cooldownMinutes} minutes.`;
}

export function buildDailyLossAnnouncement(maxDailyLossPct: number): string {
  return `Jude, the daily loss limit of ${maxDailyLossPct} percent has been reached. Autopilot is now locked until the next trading day.`;
}

/** Spoken the moment the trading window (sessionAlerts.ts's currentKillzoneStatus -- the
 * London breakout window while only it trades) opens or closes -- see useVoiceAssistant's
 * session-status poll. Purely informational, mirrors the mobile push notification's wording. */
export function buildKillzoneAnnouncement(opened: boolean): string {
  return opened
    ? "Jude, the London breakout window just opened. I'm watching your pairs until noon Nigeria time."
    : "Jude, the London breakout window just closed. No new autopilot trades until 8am Nigeria time on the next weekday.";
}

/** Spoken only for a real caution/warning transition on an open position (see
 * positionRiskStore.ts -- the server only ever emits a "position_risk" event on a
 * genuine level change, so every call here already represents real new information,
 * not a repeat). Never spoken for "aligned" -- see useVoiceAssistant's own caller,
 * which filters that out before this is ever reached. */
export function buildPositionRiskAnnouncement(pair: Pair, direction: "long" | "short", level: Exclude<PositionRiskLevel, "aligned">, reason: string): string {
  const pairName = PAIR_SPOKEN_NAMES[pair];
  const sideWord = direction === "long" ? "buy" : "sell";
  const prefix = level === "warning" ? "Warning" : "Caution";
  return `Jude, ${prefix}. Your ${pairName} ${sideWord} position: ${reason}`;
}

export type VoiceCommand =
  | { kind: "hard_confirm" }
  | { kind: "soft_confirm" }
  | { kind: "decline" }
  | { kind: "emergency_stop" }
  | { kind: "query_profit" }
  | { kind: "query_positions" }
  | { kind: "query_autopilot_status" }
  | { kind: "unrecognized" };

/** Exported so other exact-phrase safety gates (e.g. the chat tool layer's confirm-phrase
 * check) normalize identically to the voice grammar's own hard_confirm match -- one
 * normalization rule, not two that could quietly drift apart. */
export function normalize(text: string): string {
  return text
    .trim()
    .toUpperCase()
    .replace(/[^\w\s]/g, "")
    .replace(/\s+/g, " ");
}

// Soft phrases alone are deliberately NOT enough to execute -- they only arm a re-prompt
// for the exact hard-confirm phrase (see useVoiceAssistant's "soft_confirm" handling).
// A bare affirmative is the one exception: while a trade is genuinely pending,
// parseVoiceCommand below treats any of AFFIRMATIVE_WORDS as a hard-confirm instead of
// falling through to this list -- so it never actually reaches this soft-confirm bucket in
// that case. Each one stays listed here too so it's still acknowledged as an (inert)
// soft-confirm attempt, rather than "unrecognized", when heard with nothing pending.
const SOFT_CONFIRM_PHRASES = ["approve", "place the trade", "yes place it", "confirm", "yes", "yeah", "yep", "yup", "go ahead", "do it"];
// A real gap this covers: speech recognition transcribes natural spoken affirmatives
// literally -- someone who says "yeah" out loud gets back the transcript "yeah", not
// "yes". Requiring the single literal word "yes" meant every one of these common,
// unambiguous variants silently fell through to "unrecognized" and the trade never
// fired, which read to the operator as "saying yes does nothing" (a real, confirmed
// report, not a hypothetical). Deliberately still an exact-match set, same as the
// original "yes" alone -- broadening the WORDS accepted is not the same risk as
// broadening to a substring/fuzzy match, which would reintroduce the "eyeshadow looks
// nice" class of false trigger matchesAny's own doc comment warns about.
const AFFIRMATIVE_WORDS = new Set(["YES", "YEAH", "YEP", "YUP"]);
const DECLINE_PHRASES = ["reject", "cancel", "dont place it", "wait", "no"];
const EMERGENCY_PHRASES = ["emergency stop", "stop trading", "disable autopilot", "halt trading"];
const PROFIT_PHRASES = ["whats my current profit", "what is my profit", "show my profit", "current profit", "my profit"];
const POSITIONS_PHRASES = ["show my open trades", "what trades are open", "show open trades", "open positions", "open trades"];
const AUTOPILOT_PHRASES = ["is autopilot active", "is auto pilot active", "autopilot status"];

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Word-boundary match, not raw substring -- a bare `.includes()` here would classify
 * "I know the risk, go ahead" as a decline (because "KNOW" contains "NO") or "eyeshadow
 * looks nice" as a soft-confirm (because "EYESHADOW" contains "YES"). This drives real
 * trade confirm/decline classification, so a false match isn't just a UX annoyance. */
function matchesAny(normalized: string, phrases: string[]): boolean {
  return phrases.some((phrase) => {
    const normalizedPhrase = normalize(phrase);
    if (normalized === normalizedPhrase) return true;
    return new RegExp(`\\b${escapeRegExp(normalizedPhrase)}\\b`).test(normalized);
  });
}

/**
 * Classifies a recognized transcript. `expectedConfirmPhrase` should be the exact phrase
 * from `buildConfirmPhrase` for whichever signal is currently awaiting confirmation (or
 * null if none is pending) -- an exact match against it always counts as "hard_confirm".
 * A bare affirmative (see AFFIRMATIVE_WORDS) counts too, but ONLY while a trade is
 * genuinely pending (expectedConfirmPhrase non-null) -- with nothing pending there's
 * nothing to confirm, so it falls through to the ordinary soft-confirm bucket below (a
 * no-op there). Checked before every other bucket so "CONFIRM BUY BTCUSD" can't be
 * misread as a bare "confirm" soft-trigger.
 */
export function parseVoiceCommand(transcript: string, expectedConfirmPhrase: string | null): VoiceCommand {
  const normalized = normalize(transcript);
  if (!normalized) return { kind: "unrecognized" };

  if (expectedConfirmPhrase && (normalized === normalize(expectedConfirmPhrase) || AFFIRMATIVE_WORDS.has(normalized))) {
    return { kind: "hard_confirm" };
  }
  if (matchesAny(normalized, EMERGENCY_PHRASES)) return { kind: "emergency_stop" };
  if (matchesAny(normalized, DECLINE_PHRASES)) return { kind: "decline" };
  if (matchesAny(normalized, PROFIT_PHRASES)) return { kind: "query_profit" };
  if (matchesAny(normalized, POSITIONS_PHRASES)) return { kind: "query_positions" };
  if (matchesAny(normalized, AUTOPILOT_PHRASES)) return { kind: "query_autopilot_status" };
  if (matchesAny(normalized, SOFT_CONFIRM_PHRASES)) return { kind: "soft_confirm" };
  return { kind: "unrecognized" };
}
