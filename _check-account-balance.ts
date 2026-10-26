import MetaApi from "metaapi.cloud-sdk";

async function main() {
  const api = new MetaApi(process.env.METAAPI_TOKEN as string);
  const account = await api.metatraderAccountApi.getAccount("cdafc3db-3d48-4fcc-960d-fe660aef3495");
  const connection = account.getRPCConnection();
  await connection.connect();
  await connection.waitSynchronized(30);
  const info = await connection.getAccountInformation();
  console.log(
    JSON.stringify({
      balance: info.balance,
      equity: info.equity,
      tradeAllowed: info.tradeAllowed,
      investorMode: info.investorMode,
      currency: info.currency,
      marginMode: info.marginMode,
      leverage: info.leverage,
    })
  );
}
main().catch((e) => {
  console.error("ERROR:", e.message || e);
  process.exit(1);
});
