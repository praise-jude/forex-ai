import { describe, expect, it } from "vitest";
import { brokerSymbol, pairForPlainSymbol } from "../symbols";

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
    expect(pairForPlainSymbol("NFLX")).toBe("NFLX");
    expect(pairForPlainSymbol("MSFT")).toBe("MSFT");
    expect(pairForPlainSymbol("SPCX")).toBe("SPCX");
  });
});

describe("brokerSymbol / BROKER_SYMBOL_OVERRIDE", () => {
  // Real, confirmed bug (2026-09-16): renaming USOIL's BASE_CONFIG.symbol directly to
  // Deriv's real broker name ("US Oil", with a space) to fix brokerSymbol() silently
  // broke pairForPlainSymbol("USOIL") -- both read the same BASE_CONFIG.symbol field,
  // but they answer two unrelated questions (this app's own live broker connection vs.
  // an external ticker convention like a TradingView alert). BROKER_SYMBOL_OVERRIDE
  // exists specifically to let the two disagree safely.
  it("uses the broker-specific override for USOIL without breaking the plain-ticker match", () => {
    expect(brokerSymbol("USOIL")).toBe("US Oil");
    expect(pairForPlainSymbol("USOIL")).toBe("USOIL");
  });

  // Real, confirmed incident (2026-09-16): UKOIL isn't in today's active PAIRS, but
  // metaApiConnection.ts's stale-subscription cleanup still tries to unsubscribe it
  // defensively on every connect() (see ALL_PAIRS). Without this override it requested
  // the unsuffixed "UKOIL", a symbol Deriv's broker terminal doesn't recognize at all --
  // that single unsubscribe call hung/timed out and stalled the entire connect()
  // sequence behind it on every single attempt after switching brokers.
  it("uses the broker-specific override for UKOIL too, without breaking its plain-ticker match", () => {
    expect(brokerSymbol("UKOIL")).toBe("UK Brent Oil");
    expect(pairForPlainSymbol("UKOIL")).toBe("UKOIL");
  });
});
