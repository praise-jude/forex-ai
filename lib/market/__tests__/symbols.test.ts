import { describe, expect, it, vi } from "vitest";
import { brokerSymbol, decimals, HISTORICALLY_SUBSCRIBED_PAIRS, pairForPlainSymbol } from "../symbols";
import { PAIRS } from "../types";

describe("pairForPlainSymbol", () => {
  it("matches a plain symbol", () => {
    expect(pairForPlainSymbol("EURUSD")).toBe("EUR/USD");
  });

  it("matches with an exchange prefix stripped", () => {
    expect(pairForPlainSymbol("OANDA:XAUUSD")).toBe("XAU/USD");
    expect(pairForPlainSymbol("FX:GBPUSD")).toBe("GBP/USD");
  });

  it("matches lowercase input", () => {
    expect(pairForPlainSymbol("btcusd")).toBe("BTC/USD");
  });

  it("matches a slash-containing ticker", () => {
    expect(pairForPlainSymbol("EUR/USD")).toBe("EUR/USD");
  });

  it("matches a single-word symbol like USOIL unchanged", () => {
    expect(pairForPlainSymbol("USOIL")).toBe("USOIL");
  });

  it("returns undefined for an unrecognized symbol", () => {
    expect(pairForPlainSymbol("DOGEUSD")).toBeUndefined();
  });

  it("matches the newly-added pairs", () => {
    expect(pairForPlainSymbol("USDCHF")).toBe("USD/CHF");
    expect(pairForPlainSymbol("NZDUSD")).toBe("NZD/USD");
    expect(pairForPlainSymbol("EURJPY")).toBe("EUR/JPY");
    expect(pairForPlainSymbol("AUDJPY")).toBe("AUD/JPY");
    expect(pairForPlainSymbol("ETHUSD")).toBe("ETH/USD");
  });

  it("returns undefined for a stock ticker no longer supported (NFLX/MSFT/SPCX removed 2026-09-17)", () => {
    expect(pairForPlainSymbol("NFLX")).toBeUndefined();
    expect(pairForPlainSymbol("MSFT")).toBeUndefined();
    expect(pairForPlainSymbol("SPCX")).toBeUndefined();
  });
});

describe("brokerSymbol / BROKER_SYMBOL_OVERRIDE", () => {
  // Real, confirmed bug (2026-09-16): renaming USOIL's BASE_CONFIG.symbol directly to
  // a broker's real name that differs from the plain ticker (Deriv "US Oil", now EBC "XTIUSD") to fix brokerSymbol() silently
  // broke pairForPlainSymbol("USOIL") -- both read the same BASE_CONFIG.symbol field,
  // but they answer two unrelated questions (this app's own live broker connection vs.
  // an external ticker convention like a TradingView alert). BROKER_SYMBOL_OVERRIDE
  // exists specifically to let the two disagree safely.
  it("uses the broker-specific override for USOIL without breaking the plain-ticker match", () => {
    expect(brokerSymbol("USOIL")).toBe("XTIUSD"); // EBC (was "US Oil" on Deriv)
    expect(pairForPlainSymbol("USOIL")).toBe("USOIL");
  });
});

describe("EBC pair set (moved from Deriv 2026-09-25)", () => {
  it("watches exactly the six pairs confirmed to exist on EBC, each with its real broker symbol", () => {
    // 2026-10-27: BTC/USD removed (lost in both backtest windows; its symbol row stays), EUR/USD added.
    // 2026-11-07: gold and silver swapped for AUD/USD and AUD/JPY (London breakout backtest).
    expect([...PAIRS].sort()).toEqual(["AUD/JPY", "AUD/USD", "EUR/USD", "GBP/USD", "USD/CAD", "USOIL"]);
    expect(brokerSymbol("AUD/USD")).toBe("AUDUSD");
    expect(brokerSymbol("AUD/JPY")).toBe("AUDJPY");
    expect(brokerSymbol("EUR/USD")).toBe("EURUSD");
    expect(brokerSymbol("GBP/USD")).toBe("GBPUSD");
    expect(brokerSymbol("XAU/USD")).toBe("XAUUSD");
    expect(brokerSymbol("BTC/USD")).toBe("BTCUSD");
    expect(brokerSymbol("USOIL")).toBe("XTIUSD");
    expect(brokerSymbol("USD/CAD")).toBe("USDCAD");
    expect(brokerSymbol("XAG/USD")).toBe("XAGUSD");
  });

  it("carries EBC's own decimals for the live pairs (XAUUSD is 2 digits there, was 3 on Deriv)", () => {
    expect(decimals("XAU/USD")).toBe(2);
    expect(decimals("USOIL")).toBe(3);
    expect(decimals("GBP/USD")).toBe(5);
  });

  it("does not run the stale-unsubscribe cleanup over pairs that were never subscribed on this broker", () => {
    expect(HISTORICALLY_SUBSCRIBED_PAIRS).toEqual([]);
  });

  it("still formats the dormant Deriv-only pairs so historical journal rows render", () => {
    expect(decimals("VOL75")).toBe(2);
    expect(decimals("ETH/USD")).toBe(2);
  });
});

describe("MT5_SYMBOL_SUFFIX (EBC Standard account uses \".s\" except for crypto)", () => {
  async function withSuffix(suffix: string | undefined) {
    const previous = process.env.MT5_SYMBOL_SUFFIX;
    if (suffix === undefined) delete process.env.MT5_SYMBOL_SUFFIX;
    else process.env.MT5_SYMBOL_SUFFIX = suffix;
    vi.resetModules();
    const mod = await import("../symbols");
    if (previous === undefined) delete process.env.MT5_SYMBOL_SUFFIX;
    else process.env.MT5_SYMBOL_SUFFIX = previous;
    return mod;
  }

  it("changes nothing when the suffix is unset (the Pro account)", async () => {
    const { brokerSymbol } = await withSuffix(undefined);
    expect(brokerSymbol("GBP/USD")).toBe("GBPUSD");
    expect(brokerSymbol("USOIL")).toBe("XTIUSD");
    expect(brokerSymbol("BTC/USD")).toBe("BTCUSD");
  });

  it("appends the suffix to forex, metals and oil (including the USOIL override) but never to Bitcoin", async () => {
    const { brokerSymbol } = await withSuffix(".s");
    expect(brokerSymbol("GBP/USD")).toBe("GBPUSD.s");
    expect(brokerSymbol("USD/CAD")).toBe("USDCAD.s");
    expect(brokerSymbol("XAU/USD")).toBe("XAUUSD.s");
    expect(brokerSymbol("XAG/USD")).toBe("XAGUSD.s");
    expect(brokerSymbol("USOIL")).toBe("XTIUSD.s");
    expect(brokerSymbol("BTC/USD")).toBe("BTCUSD");
  });

  it("maps a suffixed broker symbol back to its pair", async () => {
    const { pairForBrokerSymbol } = await withSuffix(".s");
    expect(pairForBrokerSymbol("XTIUSD.s")).toBe("USOIL");
    expect(pairForBrokerSymbol("BTCUSD")).toBe("BTC/USD");
  });
});
