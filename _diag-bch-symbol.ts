// One-off, same convention as _diag-d1history.ts/_diag-trend.ts -- confirms the real
// Deriv broker symbol name and spec for Bitcoin Cash before adding it to symbols.ts's
// BASE_CONFIG, instead of guessing "BCHUSD" off the MT5 app's own display label (this
// codebase never guesses a broker symbol -- every existing BASE_CONFIG row is confirmed
// against a real getSymbolSpecification call, see that file's own comments).
import { config } from "dotenv";
config({ path: "./.env.local" });

async function main() {
  const { getBacktestAccount } = await import("./lib/market/backtest/historyLoader");
  const account = await getBacktestAccount();
  const connection = account.getRPCConnection();
  await connection.connect();
  await connection.waitSynchronized();

  const symbols = await connection.getSymbols();
  const matches = symbols.filter((s) => s.toUpperCase().includes("BCH"));
  console.log("symbols containing BCH:", matches);

  for (const symbol of matches) {
    const spec = await connection.getSymbolSpecification(symbol);
    console.log(symbol, JSON.stringify(spec, null, 2));
  }

  process.exit(0);
}

main().catch((err) => {
  console.error("FATAL:", err);
  process.exit(1);
});
