import MetaApi from "metaapi.cloud-sdk";

async function main() {
  const token = process.env.METAAPI_TOKEN as string;
  const api = new MetaApi(token);
  for (const [label, id] of [
    ["LIVE", "611eaa93-1531-4f3a-9c78-93d382df65d3"],
    ["DEMO", "9e0de927-b9d6-45f9-b709-735ff20b5057"],
  ] as const) {
    try {
      const acc = await api.metatraderAccountApi.getAccount(id);
      console.log(label, JSON.stringify({ id: acc.id, name: acc.name, login: acc.login, server: acc.server, state: acc.state, connectionStatus: acc.connectionStatus }));
    } catch (e: unknown) {
      console.log(label, id, "ERROR:", e instanceof Error ? e.message : e);
    }
  }
}
main();
