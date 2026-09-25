// One-off: deploys an existing MetaApi account by id and waits until it is connected.
// Usage: npx tsx _deploy-metaapi-account.ts <accountId>
import { config } from "dotenv";
config({ path: "./.env.local" });

async function main() {
  const id = process.argv[2];
  if (!id) throw new Error("pass the MetaApi account id as argv[2]");
  const MetaApi = (await import("metaapi.cloud-sdk/node")).default;
  const api = new MetaApi(process.env.METAAPI_TOKEN as string);
  const account = await api.metatraderAccountApi.getAccount(id);
  console.log("before:", account.name, account.state, account.connectionStatus);
  await account.deploy();
  await account.waitConnected(180);
  console.log("after:", account.name, account.state, account.connectionStatus);
  process.exit(0);
}
main().catch((e) => { console.error("FAILED:", e.message); process.exit(1); });
