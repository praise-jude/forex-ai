// One-off: adds the EBC MT5 LIVE account to MetaApi (operator request, 2026-09-25), same
// pattern as _create-ebc-demo-account.ts. The password is read from EBC_LIVE_PASSWORD in
// .env.local -- typed there by the operator, never through chat -- and is never printed.
//
// Cost/safety choices, stated rather than hidden:
//  - reliability "regular" for now (high-reliability accounts bill as 2 resource slots);
//    switch to "high" once real money is trading on it.
//  - after proving the login works (deploy + connect + read balance), it is UNDEPLOYED
//    again by default, matching how the operator stopped the Deriv live account to save
//    cost while there is no money in it. Pass --keep-deployed to leave it running.
//  - this only creates the MetaApi account. It does NOT point the app at it: the app
//    still uses METAAPI_ACCOUNT_ID / METAAPI_DEMO_ACCOUNT_ID, unchanged.
import { config } from "dotenv";
config({ path: "./.env.local" });

const LOGIN = "1447019";
const SERVER = "EBCFinancialGroupKY-Live01";

async function main() {
  const password = process.env.EBC_LIVE_PASSWORD;
  if (!password) {
    console.error("EBC_LIVE_PASSWORD is not set in .env.local -- add it there yourself (never in chat).");
    process.exit(1);
  }
  const keepDeployed = process.argv.includes("--keep-deployed");
  const MetaApi = (await import("metaapi.cloud-sdk/node")).default;
  const api = new MetaApi(process.env.METAAPI_TOKEN as string);

  const existing = await api.metatraderAccountApi.getAccountsWithInfiniteScrollPagination({ query: LOGIN });
  const already = existing.find((a) => a.login === LOGIN && a.server === SERVER);
  if (already) {
    console.log("EBC live account already exists on MetaApi. Account id:", already.id, "state:", already.state);
    process.exit(0);
  }

  const account = await api.metatraderAccountApi.createAccount({
    name: "EBC Live",
    type: "cloud-g2",
    login: LOGIN,
    password,
    server: SERVER,
    platform: "mt5",
    magic: 0,
    region: "london",
    reliability: "regular",
    quoteStreamingIntervalInSeconds: 2.5,
  });
  console.log("Created. Account id:", account.id);

  await account.deploy();
  await account.waitConnected(120);
  console.log("Login verified. state:", account.state, "connectionStatus:", account.connectionStatus);

  const connection = account.getRPCConnection();
  await connection.connect();
  await connection.waitSynchronized();
  const info = await connection.getAccountInformation();
  console.log("Account:", JSON.stringify({ balance: info.balance, currency: info.currency, leverage: info.leverage, tradeAllowed: info.tradeAllowed, name: info.name }));

  if (!keepDeployed) {
    await account.undeploy();
    console.log("Undeployed again to save cost (no money in it yet). Deploy it from the MetaApi dashboard when you fund it.");
  }
  process.exit(0);
}

main().catch((e) => {
  console.error("FAILED:", e?.message ?? e);
  if (e?.details) console.error("details:", JSON.stringify(e.details));
  process.exit(1);
});
