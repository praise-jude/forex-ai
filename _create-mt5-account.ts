// One-off, generalised from _create-ebc-*-account.ts: creates an MT5 account on MetaApi,
// verifies the login ONCE, then undeploys. The password is read from an env var NAME given
// on the command line (never printed, never on the command line itself).
//
// Usage: npx tsx _create-mt5-account.ts "<name>" <login> "<server>" <PASSWORD_ENV_VAR> [--keep-deployed]
//
// Cost/safety choices: reliability "regular" (high bills as 2 slots); undeploys again after
// the single verification unless --keep-deployed, so an unfunded account costs nothing; a
// failed sync undeploys immediately and tries nothing else, so a wrong password/server can't
// be retried into a broker lockout. Does NOT change which accounts the app uses.
import { config } from "dotenv";
config({ path: "./.env.local" });

async function main() {
  const [name, login, server, passwordVar] = process.argv.slice(2);
  if (!name || !login || !server || !passwordVar) throw new Error('usage: <name> <login> "<server>" <PASSWORD_ENV_VAR>');
  const password = process.env[passwordVar];
  if (!password) throw new Error(`${passwordVar} is not set in .env.local`);
  const keepDeployed = process.argv.includes("--keep-deployed");

  const MetaApi = (await import("metaapi.cloud-sdk/node")).default;
  const api = new MetaApi(process.env.METAAPI_TOKEN as string);

  const existing = await api.metatraderAccountApi.getAccountsWithInfiniteScrollPagination({ query: login });
  const already = existing.find((a) => a.login === login && a.server === server);
  if (already) {
    console.log("Already exists. Account id:", already.id, "state:", already.state);
    process.exit(0);
  }

  const account = await api.metatraderAccountApi.createAccount({
    name, type: "cloud-g2", login, password, server, platform: "mt5", magic: 0, region: "london",
    reliability: "regular", quoteStreamingIntervalInSeconds: 2.5,
  });
  console.log("Created. Account id:", account.id);

  let synced = false;
  try {
    await account.deploy();
    await account.waitConnected(240);
    console.log("deployed:", account.state, account.connectionStatus);
    const connection = account.getRPCConnection();
    await connection.connect();
    await connection.waitSynchronized({ timeoutInSeconds: 120 });
    const info = await connection.getAccountInformation();
    console.log("SYNCED. info:", JSON.stringify({ balance: info.balance, currency: info.currency, leverage: info.leverage, tradeAllowed: info.tradeAllowed, name: info.name }));
    synced = true;
  } catch (e) {
    console.log("NOT SYNCING / FAILED:", (e as Error).message.slice(0, 200));
  }

  if (!keepDeployed || !synced) {
    await account.undeploy().catch(() => {});
    console.log(synced ? "undeploy requested (nothing to trade yet -- deploy it from the MetaApi dashboard when funded)." : "undeploy requested -- NOT trying anything else.");
  }
  process.exit(0);
}
main().catch((e) => { console.error("FAILED:", e?.message ?? e); if (e?.details) console.error("details:", JSON.stringify(e.details)); process.exit(1); });
