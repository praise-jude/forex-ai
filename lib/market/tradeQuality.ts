import type { JournalEntry } from "./tradeJournal";

/**
 * Trade-quality score, 0-100 (operator plan 2026-12-21, step 3). DISPLAY ONLY: it never blocks or resizes a trade. The point is to
 * record a score for every trade so the journal can show whether high scores really win more. Only when demo trades prove that
 * should it be allowed to filter anything. Built only from what the signal context held when it fired; a part that was not
 * measured (e.g. no ADX or no Signer B on a breakout) is left out and the rest is scaled to 100, never guessed.
 */
export type QualityBand = "Reject (0-49)" | "Wait (50-64)" | "Moderate (65-74)" | "Strong (75-84)" | "Very strong (85-100)";

export interface QualityInput {
  direction: "long" | "short";
  confidence: number;
  adx: number;
  signerBDirection: "long" | "short" | "neutral" | "unavailable";
  session: string;
  regime: string;
  newsStatus: "clear" | "high_impact_soon" | "unavailable";
}

export function qualityBand(score: number): QualityBand {
  if (score >= 85) return "Very strong (85-100)";
  if (score >= 75) return "Strong (75-84)";
  if (score >= 65) return "Moderate (65-74)";
  if (score >= 50) return "Wait (50-64)";
  return "Reject (0-49)";
}

export function tradeQualityScore(input: QualityInput): number | null {
  const parts: { got: number; max: number }[] = [];
  if (Number.isFinite(input.confidence) && input.confidence > 0) parts.push({ got: Math.min(input.confidence, 100) * 0.3, max: 30 });
  if (Number.isFinite(input.adx) && input.adx > 0) parts.push({ got: Math.min(input.adx / 25, 1) * 15, max: 15 });
  if (input.signerBDirection !== "unavailable") {
    parts.push({ got: input.signerBDirection === input.direction ? 20 : input.signerBDirection === "neutral" ? 8 : 0, max: 20 });
  }
  parts.push({ got: input.session === "london" || input.session === "newyork" ? 10 : input.session === "asia" ? 6 : 2, max: 10 });
  const withTrend = (input.direction === "long" && input.regime === "strong_uptrend") || (input.direction === "short" && input.regime === "strong_downtrend");
  const againstTrend = (input.direction === "long" && input.regime === "strong_downtrend") || (input.direction === "short" && input.regime === "strong_uptrend");
  const regimePoints = withTrend || input.regime === "breakout" ? 15 : againstTrend ? 3 : input.regime === "news_driven" ? 3 : input.regime === "low_volatility" ? 5 : input.regime === "high_volatility" ? 8 : 7;
  parts.push({ got: regimePoints, max: 15 });
  if (input.newsStatus !== "unavailable") parts.push({ got: input.newsStatus === "clear" ? 10 : 2, max: 10 });
  if (parts.length < 3) return null;
  const max = parts.reduce((s, p) => s + p.max, 0);
  return Math.round((parts.reduce((s, p) => s + p.got, 0) / max) * 100);
}

/** The score of a closed trade, from the context saved when its signal fired. Null when there is no context. */
export function qualityForEntry(entry: Pick<JournalEntry, "context">): number | null {
  const c = entry.context;
  if (!c) return null;
  return tradeQualityScore({ direction: c.direction, confidence: c.confidence, adx: c.adx, signerBDirection: c.signerBDirection, session: c.session, regime: c.regime, newsStatus: c.newsStatus });
}
