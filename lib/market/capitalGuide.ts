// "Small capital" pair guide (operator request 2026-10-31: "write this as a reminder ...
// I want it to stand there so I can always remember"). Pure and import-free so
// forex-ai-mobile can copy it verbatim. Thresholds are the rough balances at which ONE
// 0.01-lot trade with a typical stop risks about 2% of the account (the five London
// breakout pairs: ~$1-2.50 per trade; oil: ~$5-10; gold and silver left on 2026-11-07) -- a guide, not a rule
// the engine enforces.

export interface CapitalTier {
  /** Balance (USD) from which these pairs are reasonable to trade. */
  minBalance: number;
  pairs: string[];
  note: string;
}

export const CAPITAL_TIERS: CapitalTier[] = [
  {
    minBalance: 0,
    pairs: ["EUR/USD", "GBP/USD", "AUD/USD", "USD/CAD", "AUD/JPY"],
    note: "The London breakout pairs: small risk per trade (about $1–2.50 at 0.01 lot).",
  },
  { minBalance: 300, pairs: ["USOIL"], note: "Oil moves a lot: about $5–10 risk at 0.01 lot. Manual trades only; the autopilot doesn't trade it." },
];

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
