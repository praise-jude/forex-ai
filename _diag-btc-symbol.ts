// One-off, same reasoning as _diag-bch-symbol.ts -- checks whether Deriv exposes a
// second BTC symbol (a ".conv" conversion-only variant, like it did for BCH) that could
// explain the operator seeing "2 BTC/USD" somewhere, and confirms our own BASE_CONFIG
// entry ("BTCUSD") is still the real, tradeable one.
import { config } from "dotenv";
config({ path: "./.env.local" });

async function main() {
  const { getBacktestAccount } = await import("./lib/market/backtest/historyLoader");
  const account = await getBacktestAccount();
  const connection = account.getRPCConnection();
  await connection.connect();
  await connection.waitSynchronized();

  const symbols = await connection.getSymbols();
  const matches = symbols.filter((s) => s.toUpperCase().includes("BTC"));
  console.log("symbols containing BTC:", matches);

  for (const symbol of matches) {
    const spec = await connection.getSymbolSpecification(symbol);
    console.log(symbol, "tradeMode:", spec.tradeMode, "digits:", spec.digits, "path:", spec.path, "description:", spec.description);
  }

  process.exit(0);
}

main().catch((err) => {
  console.error("FATAL:", err);
  process.exit(1);
});
