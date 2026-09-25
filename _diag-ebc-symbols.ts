// One-off, same convention as _diag-bch-symbol.ts: confirms the real EBC broker symbol
// names, digits, pip sizes, contract sizes and MINIMUM LOTS from a live getSymbolSpecification
// call (never guessed), plus account currency/leverage and whether candle timestamps
// (time vs brokerTime) are offset from UTC.
import { config } from "dotenv";
config({ path: "./.env.local" });

const ACCOUNT_ID = process.argv[2];
const KEYWORDS = ["GBPUSD", "XAU", "GOLD", "BTC", "ETH", "OIL", "WTI", "XTI", "BRENT", "VOL", "BCH"];

async function main() {
  if (!ACCOUNT_ID) throw new Error("pass the EBC demo MetaApi account id as argv[2]");
  const MetaApi = (await import("metaapi.cloud-sdk/node")).default;
  const api = new MetaApi(process.env.METAAPI_TOKEN as string);
  const account = await api.metatraderAccountApi.getAccount(ACCOUNT_ID);
  const connection = account.getRPCConnection();
  await connection.connect();
  await connection.waitSynchronized();

  const info = await connection.getAccountInformation();
  console.log("account:", JSON.stringify({ balance: info.balance, currency: info.currency, leverage: info.leverage, name: account.name }));

  const symbols = await connection.getSymbols();
  console.log("total symbols:", symbols.length);
  const matches = symbols.filter((s: string) => KEYWORDS.some((k) => s.toUpperCase().includes(k)));
  console.log("candidate symbols:", matches.join(", "));

  for (const symbol of matches) {
    try {
      const s = await connection.getSymbolSpecification(symbol);
      const p = await connection.getSymbolPrice(symbol, false).catch(() => null);
      console.log(
        JSON.stringify({
          symbol, description: s.description, path: s.path, tradeMode: s.tradeMode, digits: s.digits, pipSize: s.pipSize,
          contractSize: s.contractSize, minVolume: s.minVolume, volumeStep: s.volumeStep, maxVolume: s.maxVolume,
          stopsLevel: s.stopsLevel, price: p ? (p.bid + p.ask) / 2 : null, spread: p ? p.ask - p.bid : null,
        })
      );
    } catch (e) {
      console.log(symbol, "spec error:", (e as Error).message);
    }
  }

  const candles = await account.getHistoricalCandles("GBPUSD", "15m", new Date(), 2).catch(() => []);
  for (const c of candles) console.log("candle:", { time_utc: c.time.toISOString(), brokerTime: c.brokerTime });
  process.exit(0);
}
main().catch((e) => { console.error("FATAL:", e.message); process.exit(1); });
