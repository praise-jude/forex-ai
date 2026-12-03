"use client";

import { useEffect, useState } from "react";

interface Billing {
  enabled: boolean;
  price: number;
  currency: string;
  accessDays: number;
  minBalanceText: string;
  status: "none" | "active" | "past_due" | "free";
  paidUntil: number;
  blocked: boolean;
}

/** Shows the monthly price and paid-until date, and sends the customer to Paystack's hosted checkout. */
export function BillingCard({ justPaid }: { justPaid: boolean }) {
  const [billing, setBilling] = useState<Billing | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await fetch("/api/account/billing", { cache: "no-store" });
        if (res.ok && !cancelled) setBilling((await res.json()) as Billing);
      } catch {
        /* the card just stays hidden */
      }
    }
    void load();
    // After paying, Paystack's confirmation reaches us a few seconds later, so look again shortly.
    const id = justPaid ? setInterval(load, 4000) : null;
    return () => {
      cancelled = true;
      if (id) clearInterval(id);
    };
  }, [justPaid]);

  async function pay() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/account/billing/checkout", { method: "POST" });
      const json = (await res.json()) as { url?: string; message?: string };
      if (!res.ok || !json.url) {
        setError(json.message ?? "Could not start the payment.");
        return;
      }
      window.location.href = json.url;
    } catch {
      setError("Network error. Try again.");
    } finally {
      setBusy(false);
    }
  }

  // Billing off, or VIP: nothing to show.
  if (!billing || !billing.enabled || billing.status === "free") return null;

  const money = `${billing.currency === "USD" ? "$" : `${billing.currency} `}${billing.price.toLocaleString()}`;
  const until = billing.paidUntil > 0 ? new Date(billing.paidUntil).toLocaleDateString() : null;

  return (
    <div className="mt-4 rounded-lg border border-white/10 bg-zinc-900 p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-semibold text-zinc-100">
            Subscription: {money} for {billing.accessDays} days
          </div>
          <div className="mt-0.5 text-xs text-zinc-500">
            {billing.status === "active" && until ? `Paid until ${until}.` : billing.status === "past_due" ? `Your paid time ran out${until ? ` on ${until}` : ""}.` : "Not subscribed yet."}
          </div>
        </div>
        <button
          type="button"
          onClick={pay}
          disabled={busy}
          className="rounded-md bg-emerald-600 px-3 py-2 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy ? "Opening…" : billing.status === "active" ? `Renew for ${money}` : `Pay ${money}`}
        </button>
      </div>
      {billing.minBalanceText && <p className="mt-2 text-xs text-amber-300">{billing.minBalanceText}</p>}
      {justPaid && <p className="mt-2 text-xs text-emerald-400">Thank you. Your payment is being confirmed, this usually takes a few seconds.</p>}
      {error && <p className="mt-2 text-xs text-rose-400">{error}</p>}
      <p className="mt-2 text-[11px] text-zinc-500">
        A payment buys {billing.accessDays} days of access to trade ideas. It does not promise any trading result. Payments are handled by Paystack; we never
        see your card.
      </p>
    </div>
  );
}
