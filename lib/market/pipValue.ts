import type { Pair } from "./types";
import { pipSize } from "./symbols";
import { priceStore } from "./priceStore";

// USD is the base currency (first symbol) for these pairs, so pip value needs
// converting from the quote currency into USD via the pair's own live price.
// The other pairs already quote directly in USD, so no conversion is needed.
const USD_BASE_PAIRS: ReadonlySet<Pair> = new Set(["USD/JPY", "USD/CAD", "USD/CHF"]);

/**
 * Pip value in USD per 1.0 lot, for a USD-denominated account. Returns
 * undefined when a conversion rate is needed but no live price is available yet.
 */
export function pipValuePerLot(pair: Pair, contractSize: number): number | undefined {
  const quotePipValue = pipSize(pair) * contractSize;
  // A yen cross (AUD/JPY) quotes in yen: convert at USD/JPY, taken from the live USD/JPY price
  // or derived as AUD/JPY / AUD/USD (2026-11-07: AUD/JPY was added without a USD/JPY feed, and
  // treating yen as dollars overstated its risk ~150x).
  if (pair.endsWith("/JPY") && !USD_BASE_PAIRS.has(pair)) {
    const usdJpy = usdJpyRate(pair);
    return usdJpy === undefined ? undefined : quotePipValue / usdJpy;
  }
  if (!USD_BASE_PAIRS.has(pair)) return quotePipValue;

  const price = priceStore.get(pair);
  if (!price) return undefined;
  const mid = (price.bid + price.ask) / 2;
  return quotePipValue / mid;
}

const mid = (pair: Pair): number | undefined => {
  const price = priceStore.get(pair);
  return price ? (price.bid + price.ask) / 2 : undefined;
};

/** Yen per dollar: the USD/JPY price, else this cross divided by its base's USD price. */
export function usdJpyRate(cross: Pair): number | undefined {
  const direct = mid("USD/JPY");
  if (direct !== undefined) return direct;
  const crossMid = mid(cross);
  const baseUsd = mid(`${cross.split("/")[0]}/USD` as Pair);
  return crossMid !== undefined && baseUsd !== undefined ? crossMid / baseUsd : undefined;
}
