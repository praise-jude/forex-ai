import type { Pair } from "./types";

interface PairConfig {
  brokerSymbol: string;
  pip: number;
  decimals: number;
}

// A broker suffix (e.g. "EURUSD.a", "EURUSDm") is common on live MT5 servers.
// Configurable via env so this doesn't need a code change per broker.
const BROKER_SUFFIX = process.env.MT5_SYMBOL_SUFFIX ?? "";
// The suffix applies to every pair EXCEPT crypto: confirmed 2026-09-26 on EBC's Standard account,
// where forex/metals/oil carry ".s" (GBPUSD.s, XAUUSD.s, XTIUSD.s, USDCAD.s, XAGUSD.s) but BTCUSD has
// none -- a blanket suffix would have turned Bitcoin into a symbol that doesn't exist. (The Pro
// account uses no suffix at all, so leaving the variable unset changes nothing.)
function suffixFor(isCryptoPair: boolean): string {
  return isCryptoPair ? "" : BROKER_SUFFIX;
}

const BASE_CONFIG: Record<Pair, { symbol: string; pip: number; decimals: number }> = {
  "EUR/USD": { symbol: "EURUSD", pip: 0.0001, decimals: 5 },
  "GBP/USD": { symbol: "GBPUSD", pip: 0.0001, decimals: 5 },
  "USD/JPY": { symbol: "USDJPY", pip: 0.01, decimals: 3 },
  "AUD/USD": { symbol: "AUDUSD", pip: 0.0001, decimals: 5 },
  "USD/CAD": { symbol: "USDCAD", pip: 0.0001, decimals: 5 },
  // pip/decimals all confirmed directly from each broker symbol's own spec (not
  // guessed). Neither the SL buffer nor the sweep tolerance scale off pip anymore
  // (see signalEngine.ts's ATR-relative versions of both) — pip here only feeds
  // position sizing, where it's dimensionally self-cancelling, so the broker's own
  // value is the right one to use rather than an artificial calibration.
  //
  // MOVED TO EBC 2026-09-25 (operator dropped Deriv): the four LIVE pairs below
  // (GBP/USD, XAU/USD, BTC/USD, USOIL) now carry EBC Financial Group's own values,
  // confirmed against real getSymbolSpecification calls on the EBC demo account
  // (GBPUSD digits 5/pip 0.0001; XAUUSD digits 2/pip 0.01, was 3 on Deriv; BTCUSD digits
  // 2/pip 0.01; XTIUSD digits 3/pip 0.01, was pip 1 on Deriv). The dormant rows further
  // down keep their old Deriv-era values -- they exist only so historical journal rows for
  // those pairs still format correctly, and are never subscribed (see PAIRS).
  "XAU/USD": { symbol: "XAUUSD", pip: 0.01, decimals: 2 },
  "XAG/USD": { symbol: "XAGUSD", pip: 0.01, decimals: 3 },
  "USOIL": { symbol: "USOIL", pip: 0.01, decimals: 3 },
  "BTC/USD": { symbol: "BTCUSD", pip: 0.01, decimals: 2 },
  // Confirmed against a real getSymbolSpecification call on this account's own
  // USDCHFm/NZDUSDm/EURJPYm symbols, same discipline as every other row above.
  "USD/CHF": { symbol: "USDCHF", pip: 0.0001, decimals: 5 },
  "NZD/USD": { symbol: "NZDUSD", pip: 0.0001, decimals: 5 },
  "EUR/JPY": { symbol: "EURJPY", pip: 0.01, decimals: 3 },
  // Confirmed against a real getSymbolSpecification call on this account's own
  // AUDJPYm symbol (digits: 3, pipSize: 0.01), same discipline as every other row above.
  "AUD/JPY": { symbol: "AUDJPY", pip: 0.01, decimals: 3 },
  // Confirmed against a real getSymbolSpecification call on this account's own
  // ETHUSDm symbol (digits: 2, pipSize: 0.01) -- identical shape to BTC/USD above.
  "ETH/USD": { symbol: "ETHUSD", pip: 0.01, decimals: 2 },
  // Confirmed 2026-09-16 against a real getSymbolSpecification call on Deriv (SVG)
  // LLC's own account: contractSize 1, digits 2, tickSize 0.01 -- same shape as BTC/USD
  // and ETH/USD above. Real broker name directly, no BROKER_SYMBOL_OVERRIDE needed --
  // unlike USOIL (which needed one, see below), there's no pre-existing external
  // plain-ticker convention (a TradingView alert, say) for this brand-new pair that a
  // space-containing broker name here would collide with.
  VOL75: { symbol: "Volatility 75 Index", pip: 0.01, decimals: 2 },
  // Confirmed 2026-09-23 against a real getSymbolSpecification call on this account:
  // digits 3, pipSize 0.01, contractSize 1 (same shape as BTC/USD and ETH/USD above).
  // NOT "BCHUSD.conv" -- that's a conversion-only symbol (tradeMode DISABLED) the same
  // account also exposes; the real tradeable one has no suffix.
  "BCH/USD": { symbol: "BCHUSD", pip: 0.01, decimals: 3 },
};

// Crypto trades 24/7 with no ICT-style institutional session structure the killzone
// concept (see sessions.ts) was built around — signalEngine.ts exempts these pairs
// from that gate rather than arbitrarily restricting them to forex trading hours.
const CRYPTO_PAIRS: ReadonlySet<Pair> = new Set(["BTC/USD", "ETH/USD", "BCH/USD"]);

export function isCrypto(pair: Pair): boolean {
  return CRYPTO_PAIRS.has(pair);
}

// Individual stocks (NFLX/MSFT/SPCX) traded on this app once, each on its own daily
// window (confirmed via real quoteSessions/tradeSessions data), neither the forex
// killzone window nor crypto's 24/7 pattern -- signalEngine.ts's own isStock() exemption
// existed for that. Removed entirely 2026-09-17 (operator: "remove pairs we are not
// using") along with the pairs themselves; STOCK_PAIRS stays as a real, empty set (not
// deleted outright) so isStock() and its two real call sites (signalEngine.ts,
// marketHours.ts) keep working correctly -- always false, since there are no stock
// pairs left -- without touching that gate logic for a hypothetical future stock pair.
const STOCK_PAIRS: ReadonlySet<Pair> = new Set([]);

export function isStock(pair: Pair): boolean {
  return STOCK_PAIRS.has(pair);
}

// Oil (USOIL) is a USD-quoted commodity that trends through Asia and the full US
// session, not a forex pair -- unlike the FX majors, its move isn't concentrated in the
// London/NY overlap. signalEngine.ts exempts it from the killzone gate for the same
// structural reason it exempts crypto (see its own comment): restricting a 23-hour
// commodity to a 5-hour forex window would suppress the majority of its real setups.
// This is what "USOIL as a priority instrument" concretely means in the engine.
const COMMODITY_PAIRS: ReadonlySet<Pair> = new Set(["USOIL"]);

export function isCommodity(pair: Pair): boolean {
  return COMMODITY_PAIRS.has(pair);
}

// Synthetic/volatility indices (VOL75) are generated continuously by the broker's own
// servers, not a real-world market -- like crypto, there is no weekend close and no gap
// to reopen from. Found missing 2026-09-19: marketHours.ts's isMarketClosed() and
// MarketClosedBanner.tsx's WEEKLY_SESSION_PAIRS both only exempted isCrypto/isStock, so
// VOL75 fell through to the regular forex weekly-close check and was shown as "CLOSED"
// on the weekend dashboard despite live price data confirming it was actively ticking
// (tradeMode FULL, not stale) the whole time -- display-only, never affected execution.
const VOLATILITY_INDEX_PAIRS: ReadonlySet<Pair> = new Set(["VOL75"]);

export function isVolatilityIndex(pair: Pair): boolean {
  return VOLATILITY_INDEX_PAIRS.has(pair);
}

const BY_PLAIN_SYMBOL: Map<string, Pair> = new Map(
  Object.entries(BASE_CONFIG).map(([pair, cfg]) => [cfg.symbol, pair as Pair])
);

/**
 * Maps an external, unsuffixed ticker (e.g. a TradingView alert's "OANDA:XAUUSD" or
 * "EURUSD") to a Pair, reusing BASE_CONFIG as the single source of truth rather than a
 * second hand-maintained table. Strips a leading "EXCHANGE:" prefix and any "/", then
 * matches case-insensitively. Returns undefined for anything unrecognized -- callers
 * must reject rather than guess a pair for money-moving input.
 */
export function pairForPlainSymbol(symbol: string): Pair | undefined {
  const normalized = symbol
    .trim()
    .toUpperCase()
    .replace(/^[A-Z_]+:/, "")
    .replace(/\//g, "");
  return BY_PLAIN_SYMBOL.get(normalized);
}

// Every Pair the type union has ever named, not just today's watched PAIRS -- see
// metaApiConnection.ts's stale-subscription cleanup, which needs the FULL historical
// set (including pairs that were once widened-to and later reverted, e.g. XAG/USD,
// ETH/USD) to explicitly unsubscribe them, regardless of whether this session's own
// client-side subscription cache happens to know about them.
export const ALL_PAIRS: Pair[] = Object.keys(BASE_CONFIG) as Pair[];

// Pairs that were ever actually SUBSCRIBED on the CURRENT broker's account and so could
// linger as ghost subscriptions needing the stale-unsubscribe cleanup in
// metaApiConnection.ts's connect(). Empty for EBC (2026-09-25): a brand-new account on a
// different broker never subscribed anything, and running that cleanup over ALL_PAIRS
// there would just spend ~6.5s + up to an 8s timeout per symbol the broker may not even
// recognise (VOL75, ETH/USD, BCH/USD don't exist on EBC) -- the exact compounding delay
// documented at STALE_UNSUBSCRIBE_TIMEOUT_MS, pushing connect() toward the connection
// watchdog's patience. If a ghost ever appears on this broker, add its pair here.
export const HISTORICALLY_SUBSCRIBED_PAIRS: Pair[] = [];

// A handful of brokers rename a symbol outright rather than just adding a suffix (e.g.
// Deriv's "US Oil", with a space and mixed case, instead of Exness's flat "USOILm") --
// BROKER_SUFFIX alone can't express that. Deliberately separate from BASE_CONFIG.symbol
// itself: that field also feeds pairForPlainSymbol/BY_PLAIN_SYMBOL below, which parses
// EXTERNAL tickers (TradingView alerts, manual chat input) that have nothing to do with
// whatever this app's own current broker happens to call the symbol internally --
// changing BASE_CONFIG.symbol to "US Oil" broke "USOIL" (the real external convention)
// matching entirely. This override only ever affects the real broker connection.
const BROKER_SYMBOL_OVERRIDE: Partial<Record<Pair, string>> = {
  // Confirmed 2026-09-25 against a real getSymbolSpecification call on the EBC demo
  // account ("Energy\XTIUSD", "US Dollar vs Crude Oil", contractSize 1000, min 0.01 lot).
  // Was "US Oil" on Deriv (2026-09-16) and "USOILm" on Exness before that.
  USOIL: "XTIUSD",
};

const CONFIG: Record<Pair, PairConfig> = Object.fromEntries(
  Object.entries(BASE_CONFIG).map(([pair, cfg]) => [
    pair,
    { brokerSymbol: (BROKER_SYMBOL_OVERRIDE[pair as Pair] ?? cfg.symbol) + suffixFor(CRYPTO_PAIRS.has(pair as Pair)), pip: cfg.pip, decimals: cfg.decimals },
  ])
) as Record<Pair, PairConfig>;

const BY_BROKER_SYMBOL: Map<string, Pair> = new Map(
  Object.entries(CONFIG).map(([pair, cfg]) => [cfg.brokerSymbol, pair as Pair])
);

export function brokerSymbol(pair: Pair): string {
  return CONFIG[pair].brokerSymbol;
}

export function pairForBrokerSymbol(symbol: string): Pair | undefined {
  return BY_BROKER_SYMBOL.get(symbol);
}

export function pipSize(pair: Pair): number {
  return CONFIG[pair].pip;
}

export function decimals(pair: Pair): number {
  return CONFIG[pair].decimals;
}
