/** The typical dollars risked per trade: the median of the trades that have a risk figure. Null when there are none. */
export function typicalRiskDollars(entries: { riskDollars: number | null }[]): number | null {
  const values = entries.map((e) => e.riskDollars).filter((v): v is number => v !== null && v > 0).sort((a, b) => a - b);
  if (values.length === 0) return null;
  const mid = Math.floor(values.length / 2);
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
}

/** A trade is "small size" when it risked under half the typical amount. The journal does not store why; the app cuts size for a trade that matches one already open, or after losses. */
export function isSmallSize(riskDollars: number | null, typical: number | null): boolean {
  return riskDollars !== null && typical !== null && riskDollars < typical * 0.5;
}
