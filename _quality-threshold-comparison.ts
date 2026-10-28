// Ad-hoc comparison tool, same convention as _backtest-gate-comparison.ts -- answers a
// real operator question (2026-10-28): "what would my results have been if the autopilot
// only took SMC setups scoring >= N?" using the REAL closed trades in journal_entries,
// not a backtest. Read-only: never touches config or the database.
//
// Usage:  npx tsx _quality-threshold-comparison.ts [account] [days]
//   account: live | demo | all   (default: all)
//   days:    lookback window     (default: 30)
//
// Only trades whose journaled context carries a setupQuality score are counted (SMC
// trades -- range/trend engine trades are never scored, see scoreSetupQuality's doc).
import { config } from "dotenv";
config({ path: "./.env.local" });

import { Pool } from "pg";

const THRESHOLDS = [0, 65, 70, 75, 80, 85];

interface Row {
  account: string;
  pair: string;
  profit: number;
  r_multiple: number | null;
  reason: string;
  quality: number | null;
}

function summarize(rows: Row[]) {
  const n = rows.length;
  const wins = rows.filter((r) => r.profit > 0);
  const losses = rows.filter((r) => r.profit <= 0);
  const withR = rows.filter((r) => r.r_multiple !== null);
  const totalR = withR.reduce((s, r) => s + (r.r_multiple ?? 0), 0);
  const avgWinR = wins.filter((r) => r.r_multiple !== null).reduce((s, r, _, a) => s + (r.r_multiple ?? 0) / a.length, 0);
  const avgLossR = losses.filter((r) => r.r_multiple !== null).reduce((s, r, _, a) => s + (r.r_multiple ?? 0) / a.length, 0);
  const grossWin = wins.reduce((s, r) => s + r.profit, 0);
  const grossLoss = Math.abs(losses.reduce((s, r) => s + r.profit, 0));
  return {
    trades: n,
    winRate: n ? (wins.length / n) * 100 : 0,
    netProfit: rows.reduce((s, r) => s + r.profit, 0),
    totalR,
    expectancyR: withR.length ? totalR / withR.length : 0,
    avgWinR,
    avgLossR,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0,
  };
}

async function main() {
  const account = process.argv[2] ?? "all";
  const days = Number(process.argv[3] ?? 30);
  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL is not set (put it in .env.local or the environment)");
    process.exit(1);
  }
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const params: unknown[] = [days];
  let where = "closed_at >= now() - ($1::int * interval '1 day')";
  if (account !== "all") {
    params.push(account);
    where += " AND account = $2";
  }
  const { rows } = await pool.query<Row>(
    `SELECT account, pair, profit, r_multiple, reason,
            (context->'setupQuality'->>'total')::int AS quality
       FROM journal_entries
      WHERE ${where}
      ORDER BY closed_at`,
    params
  );
  await pool.end();

  const scored = rows.filter((r) => r.quality !== null);
  console.log(`\n${rows.length} closed trades in the last ${days}d (${account}); ${scored.length} have a setup-quality score.\n`);
  if (scored.length === 0) return;

  const fmt = (v: number, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : "inf");
  console.log("min score | trades | win %  | net P/L    | total R | exp R/trade | avg win R | avg loss R | PF");
  console.log("----------|--------|--------|------------|---------|-------------|-----------|------------|------");
  for (const t of THRESHOLDS) {
    const s = summarize(scored.filter((r) => (r.quality ?? 0) >= t));
    console.log(
      `${(t === 0 ? "none" : `>= ${t}`).padEnd(9)} | ${String(s.trades).padStart(6)} | ${fmt(s.winRate, 1).padStart(6)} | ${fmt(s.netProfit).padStart(10)} | ${fmt(s.totalR).padStart(7)} | ${fmt(s.expectancyR, 3).padStart(11)} | ${fmt(s.avgWinR).padStart(9)} | ${fmt(s.avgLossR).padStart(10)} | ${fmt(s.profitFactor)}`
    );
  }

  // The trades a 75 floor would have skipped, so the effect is concrete, not just a total.
  const skipped = scored.filter((r) => (r.quality ?? 0) < 75);
  const s = summarize(skipped);
  console.log(`\nA 75 floor would have skipped ${s.trades} trades: net ${fmt(s.netProfit)}, ${fmt(s.totalR)}R, win rate ${fmt(s.winRate, 1)}%.`);
  console.log("Small samples (under ~30 trades in a row) are noise -- treat them as a hint, not proof.\n");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
