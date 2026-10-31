// "Small capital" pair guide (operator request 2026-10-31: "write this as a reminder ...
// I want it to stand there so I can always remember"). Pure and import-free so
// forex-ai-mobile can copy it verbatim. Thresholds are the rough balances at which ONE
// 0.01-lot trade with a typical stop risks about 2% of the account (EUR/USD, GBP/USD,
// USD/CAD: ~$1-2.50 per trade; oil/silver: ~$5-10; gold: ~$10-15) -- a guide, not a rule
// the engine enforces.

export interface CapitalTier {
  /** Balance (USD) from which these pairs are reasonable to trade. */
  minBalance: number;
  pairs: string[];
  note: string;
}

export const CAPITAL_TIERS: CapitalTier[] = [
  { minBalance: 0, pairs: ["EUR/USD", "GBP/USD", "USD/CAD"], note: "Small risk per trade (about $1–2.50 at 0.01 lot). Trade these while the balance is small." },
  { minBalance: 300, pairs: ["USOIL", "XAG/USD"], note: "Bigger moves — about $5–10 risk at 0.01 lot." },
  { minBalance: 500, pairs: ["XAU/USD"], note: "Gold moves a lot — about $10–15 risk at 0.01 lot." },
];

/** Balance at which the autopilot can usually size EUR/USD, GBP/USD and USD/CAD itself at 2%. */
export const AUTOPILOT_FX_BALANCE = 100;
/** Balance from which dropping risk back to 1% still leaves the autopilot room to trade. */
export const LOWER_RISK_BALANCE = 300;

export function capitalGuide(balance: number | null): {
  unlocked: CapitalTier[];
  locked: CapitalTier[];
  next: CapitalTier | null;
  /** 0-1 progress from the last unlocked tier toward the next one. */
  progress: number;
} {
  const b = balance ?? 0;
  const unlocked = CAPITAL_TIERS.filter((t) => b >= t.minBalance);
  const locked = CAPITAL_TIERS.filter((t) => b < t.minBalance);
  const next = locked[0] ?? null;
  const floor = unlocked[unlocked.length - 1]?.minBalance ?? 0;
  const progress = next ? Math.min(1, Math.max(0, (b - floor) / (next.minBalance - floor))) : 1;
  return { unlocked, locked, next, progress };
}
