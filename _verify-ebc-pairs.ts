// One-off: proves the app's PAIRS + brokerSymbol() mapping actually work on the EBC demo
// account -- symbol exists, spec readable, live price, and history on every timeframe
// seedHistory.ts seeds -- BEFORE production is pointed at EBC.
import { config } from "dotenv";
config({ path: "./.env.local" });

const ACCOUNT_ID = process.argv[2];
const TIMEFRAMES = ["5m", "15m", "30m", "1h", "4h", "1d"];

async function main() {
  const { PAIRS } = await import("./lib/market/types");
  const { brokerSymbol } = await import("./lib/market/symbols");
  const MetaApi = (await import("metaapi.cloud-sdk/node")).default;
  const api = new MetaApi(process.env.METAAPI_TOKEN as string);
  const account = await api.metatraderAccountApi.getAccount(ACCOUNT_ID);
  const connection = account.getRPCConnection();
  await connection.connect();
  await connection.waitSynchronized();
  const symbols = new Set(await connection.getSymbols());

  let failures = 0;
  for (const pair of PAIRS) {
    const symbol = brokerSymbol(pair);
    const exists = symbols.has(symbol);
    if (!exists) { failures++; console.log(`FAIL ${pair} -> ${symbol}: symbol not on this broker`); continue; }
    const spec = await connection.getSymbolSpecification(symbol);
    const price = await connection.getSymbolPrice(symbol, false);
    const counts: string[] = [];
    for (const tf of TIMEFRAMES) {
      const candles = await account.getHistoricalCandles(symbol, tf, new Date(), 300);
      counts.push(`${tf}:${candles.length}`);
      if (candles.length < 200) failures++;
    }
    console.log(`OK   ${pair} -> ${symbol} | tradeMode ${spec.tradeMode} | digits ${spec.digits} | mid ${((price.bid + price.ask) / 2).toFixed(spec.digits)} | candles ${counts.join(" ")}`);
  }
  console.log(failures === 0 ? "ALL PAIRS VERIFIED" : `${failures} problem(s) found`);
  process.exit(failures === 0 ? 0 : 1);
}
main().catch((e) => { console.error("FATAL:", e.message); process.exit(1); });
