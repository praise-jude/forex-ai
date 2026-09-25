// One-off: creates the EBC MT5 DEMO account on MetaApi (operator request, 2026-09-25).
// The demo password is read from EBC_DEMO_PASSWORD in .env.local -- the operator types it
// there themselves so it never passes through chat -- and is never printed. Settings mirror
// the existing Deriv accounts (cloud-g2, london, magic 0) except reliability "regular"
// instead of "high": high-reliability accounts bill as 2 resource slots each, and this is
// a throwaway demo used for symbol mapping/testing, not production trading.
import { config } from "dotenv";
config({ path: "./.env.local" });

const LOGIN = "81521";
const SERVER = "EBCFinancialGroupKY-Demo";

async function main() {
  const password = process.env.EBC_DEMO_PASSWORD;
  if (!password) {
    console.error("EBC_DEMO_PASSWORD is not set in .env.local -- add it there first (never in chat).");
    process.exit(1);
  }
  const MetaApi = (await import("metaapi.cloud-sdk/node")).default;
  const api = new MetaApi(process.env.METAAPI_TOKEN as string);

  const existing = await api.metatraderAccountApi.getAccountsWithInfiniteScrollPagination({ query: LOGIN });
  const already = existing.find((a) => a.login === LOGIN && a.server === SERVER);
  if (already) {
    console.log("EBC demo account already exists. Account id:", already.id, "state:", already.state);
    process.exit(0);
  }

  const account = await api.metatraderAccountApi.createAccount({
    name: "EBC Demo",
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
  console.log("Deployed and connected. state:", account.state, "connectionStatus:", account.connectionStatus);
  process.exit(0);
}

main().catch((e) => {
  console.error("FAILED:", e?.message ?? e);
  if (e?.details) console.error("details:", JSON.stringify(e.details));
  process.exit(1);
});
