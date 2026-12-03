import { describe, expect, it } from "vitest";
import { MetaApiRestError, clientBase, getAccountInformation, getSymbolSpec, placeMarketOrder, type MemberCreds } from "../metaApiRest";

const creds: MemberCreds = { accountId: "cdafc3db-3d48-4fcc-960d-fe660aef3495", token: "tok", region: "london" };

function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe("metaApiRest", () => {
  it("builds the regional address", () => {
    expect(clientBase("london")).toBe("https://mt-client-api-v1.london-a.agiliumtrade.ai");
    expect(clientBase("new-york")).toBe("https://mt-client-api-v1.new-york-a.agiliumtrade.ai");
  });

  it("reads account information with the member's own token", async () => {
    const { f, calls } = fakeFetch(200, { server: "EBC-Demo", balance: 50000, equity: 49990, currency: "USD", tradeAllowed: true });
    const info = await getAccountInformation(creds, f);
    expect(info).toEqual({ server: "EBC-Demo", balance: 50000, equity: 49990, currency: "USD", tradeAllowed: true });
    expect(calls[0].url).toContain("/users/current/accounts/cdafc3db-3d48-4fcc-960d-fe660aef3495/account-information");
    expect((calls[0].init?.headers as Record<string, string>)["auth-token"]).toBe("tok");
  });

  it("explains an account that has not synchronised yet", async () => {
    const { f } = fakeFetch(200, { server: "x" });
    await expect(getAccountInformation(creds, f)).rejects.toThrow(/not synchronised/);
  });

  it("turns an error status into a readable error with MetaApi's own message", async () => {
    const { f } = fakeFetch(401, { message: "invalid token" });
    await expect(getAccountInformation(creds, f)).rejects.toMatchObject({ message: "invalid token", status: 401 });
  });

  it("maps a symbol specification and rejects an unusable one", async () => {
    const ok = fakeFetch(200, { contractSize: 100000, volumeStep: 0.01, minVolume: 0.01, maxVolume: 100, point: 0.00001 });
    expect(await getSymbolSpec(creds, "EURUSD.s", ok.f)).toEqual({ contractSize: 100000, volumeStep: 0.01, volumeMin: 0.01, volumeMax: 100, point: 0.00001 });
    expect(ok.calls[0].url).toContain("/symbols/EURUSD.s/specification");
    const bad = fakeFetch(200, { contractSize: 100000 });
    await expect(getSymbolSpec(creds, "EURUSD.s", bad.f)).rejects.toThrow(MetaApiRestError);
  });

  it("sends a market order and accepts the MetaTrader 'done' code", async () => {
    const { f, calls } = fakeFetch(200, { numericCode: 10009, stringCode: "TRADE_RETCODE_DONE", orderId: "5", positionId: "6" });
    const r = await placeMarketOrder(creds, { symbol: "EURUSD.s", direction: "short", volume: 0.1, stopLoss: 1.1, takeProfit: 1.09, comment: "FXAI EUR/USD" }, f);
    expect(r).toEqual({ orderId: "5", positionId: "6" });
    const sent = JSON.parse(String(calls[0].init?.body));
    expect(sent).toMatchObject({ actionType: "ORDER_TYPE_SELL", symbol: "EURUSD.s", volume: 0.1, stopLoss: 1.1, takeProfit: 1.09 });
    expect(calls[0].init?.method).toBe("POST");
  });

  it("treats any other return code as a refusal", async () => {
    const { f } = fakeFetch(200, { numericCode: 10016, stringCode: "TRADE_RETCODE_INVALID_STOPS", message: "Invalid stops" });
    await expect(placeMarketOrder(creds, { symbol: "EURUSD.s", direction: "long", volume: 0.1, stopLoss: 1, takeProfit: 2, comment: "x" }, f)).rejects.toThrow(/refused the order: TRADE_RETCODE_INVALID_STOPS/);
  });
});
