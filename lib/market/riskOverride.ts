/**
 * Real gap found 2026-09-19: ManualTradeWidget/OnDemandSignalWidget always send an
 * explicit riskPct (the account's own configured default, pre-filled, whether or not
 * the operator actually touched the field) as executionEngine.ts's riskPctOverride --
 * which that function then treats as "a human's deliberate decision" and, by design,
 * exempts from every protective size-shrinking system (de-escalation, adaptive engine/
 * session sizing). That was never the intent: those systems are meant to be bypassable
 * only by an ACTUAL deliberate override (the proposal card's "Edit Risk" field,
 * genuinely changed), not by a value that just happens to equal the default because the
 * operator never touched the box. Comparing against the configured default here --
 * not trusting presence/absence of the parameter alone -- restores real protection for
 * the common case while still fully respecting a genuinely different, deliberate number.
 *
 * A genuine override is also capped, not unbounded -- the account's own configured
 * riskPerTradePct times MAX_OVERRIDE_MULTIPLE, or ABSOLUTE_RISK_CEILING_PCT, whichever
 * is smaller, so a fat-fingered or mistyped value (an extra digit, a decimal point in
 * the wrong place) can never reach the broker even though a deliberate
 * above-normal-conviction size still can.
 */

export const MAX_OVERRIDE_MULTIPLE = 3;
export const ABSOLUTE_RISK_CEILING_PCT = 2;
const SAME_AS_DEFAULT_EPSILON = 0.0001;

export interface NormalizedRiskOverride {
  /** The value to actually pass through as executionEngine.ts's riskPctOverride --
   * undefined if this isn't a genuine override (missing, invalid, or equal to the
   * account's own configured default). */
  value: number | undefined;
  /** True only when the raw input WAS a genuine override but got reduced by the
   * ceiling -- for logging, never a behavior branch itself. */
  wasCapped: boolean;
}

/** Pure. See this file's own module doc comment for the full reasoning. */
export function normalizeRiskPctOverride(raw: number | undefined, configuredRiskPct: number): NormalizedRiskOverride {
  const isGenuine =
    raw !== undefined && Number.isFinite(raw) && raw > 0 && Math.abs(raw - configuredRiskPct) > SAME_AS_DEFAULT_EPSILON;
  if (!isGenuine) return { value: undefined, wasCapped: false };

  const ceiling = Math.min(configuredRiskPct * MAX_OVERRIDE_MULTIPLE, ABSOLUTE_RISK_CEILING_PCT);
  const capped = Math.min(raw as number, ceiling);
  return { value: capped, wasCapped: capped < (raw as number) };
}
