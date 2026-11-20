import { afterEach, describe, expect, it, vi } from "vitest";
import { isAccountConfigured, usesMt5Bridge } from "../metaApiConnection";

describe("per-account broker backend", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("uses MetaApi for both accounts by default", () => {
    expect(usesMt5Bridge("live")).toBe(false);
    expect(usesMt5Bridge("demo")).toBe(false);
    expect(usesMt5Bridge()).toBe(false);
  });

  it("MARKET_BACKEND_DEMO moves only the demo account to the bridge, never live", () => {
    vi.stubEnv("MARKET_BACKEND_DEMO", "mt5bridge");
    expect(usesMt5Bridge("demo")).toBe(true);
    expect(usesMt5Bridge("live")).toBe(false);
    expect(usesMt5Bridge()).toBe(false);
  });

  it("MARKET_BACKEND still moves everything, as before", () => {
    vi.stubEnv("MARKET_BACKEND", "mt5bridge");
    expect(usesMt5Bridge("live")).toBe(true);
    expect(usesMt5Bridge("demo")).toBe(true);
  });

  it("a bridged demo counts as configured only with its own bridge URL and secret, and live is unaffected", () => {
    vi.stubEnv("MARKET_BACKEND_DEMO", "mt5bridge");
    vi.stubEnv("METAAPI_TOKEN", "t");
    vi.stubEnv("METAAPI_ACCOUNT_ID", "a");
    expect(isAccountConfigured("demo")).toBe(false);
    vi.stubEnv("MT5_DEMO_BRIDGE_URL", "https://bridge.example");
    vi.stubEnv("MT5_DEMO_BRIDGE_SECRET", "s");
    expect(isAccountConfigured("demo")).toBe(true);
    expect(isAccountConfigured("live")).toBe(true); // still the MetaApi pair
  });
});
