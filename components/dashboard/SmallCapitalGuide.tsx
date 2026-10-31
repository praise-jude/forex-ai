"use client";

import { usePolledResource } from "@/lib/hooks/usePolledResource";
import { AUTOPILOT_FX_BALANCE, capitalGuide, LOWER_RISK_BALANCE } from "@/lib/market/capitalGuide";

// /api/system-health returns one block per account; the guide reads the live account.
interface SystemHealth {
  live?: { accountInfo: { balance?: number; equity?: number } | null };
}

const POLL_MS = 60_000;
const fetchHealth = async (): Promise<SystemHealth> => (await fetch("/api/system-health")).json();

/**
 * Always-visible "which pairs can I trade at my balance" reminder (lib/market/capitalGuide.ts),
 * driven by the live account balance, with the next unlock and progress toward it.
 */
export function SmallCapitalGuide() {
  const { data } = usePolledResource<SystemHealth>("system-health", fetchHealth, POLL_MS);
  const balance = data?.live?.accountInfo?.balance ?? null;
  const g = capitalGuide(balance);
  const money = (n: number) => `$${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

  return (
    <section className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-emerald-300">📌 Small capital reminder</h2>
        <span className="text-xs text-zinc-400">Balance: {balance === null ? "…" : money(balance)}</span>
      </div>

      <ul className="mt-2 flex flex-col gap-1.5 text-sm">
        {g.unlocked.map((t) => (
          <li key={t.minBalance}>
            <span className="font-semibold text-emerald-300">✅ Trade now: {t.pairs.join(", ")}</span>
            <span className="block text-xs text-zinc-400">{t.note}</span>
          </li>
        ))}
        {g.locked.map((t) => (
          <li key={t.minBalance}>
            <span className="font-semibold text-zinc-400">
              🔒 From {money(t.minBalance)}: {t.pairs.join(", ")}
            </span>
            <span className="block text-xs text-zinc-500">{t.note}</span>
          </li>
        ))}
      </ul>

      {g.next && balance !== null && (
        <div className="mt-2.5">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
            <div className="h-full rounded-full bg-emerald-400" style={{ width: `${Math.round(g.progress * 100)}%` }} />
          </div>
          <p className="mt-1 text-xs text-zinc-400">
            {money(Math.max(0, g.next.minBalance - balance))} more to unlock {g.next.pairs.join(", ")}.
          </p>
        </div>
      )}

      <p className="mt-2 text-xs text-zinc-500">
        Always keep the stop loss. At about {money(AUTOPILOT_FX_BALANCE)} the autopilot starts placing EUR/USD, GBP/USD and USD/CAD by
        itself; from about {money(LOWER_RISK_BALANCE)}, consider lowering Risk per trade to 1%.
      </p>
    </section>
  );
}
