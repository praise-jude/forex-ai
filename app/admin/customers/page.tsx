"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  SETUP_STAGES,
  SETUP_STAGE_LABEL,
  SETUP_TIERS,
  SETUP_TIER_LABEL,
  type CustomerSetup,
  type SetupStage,
  type SetupTier,
} from "@/lib/account/customerSetupModel";

interface Customer {
  id: string;
  email: string;
  name: string | null;
  emailVerified: boolean;
  googleLinked: boolean;
  createdAt: number;
  setup: CustomerSetup;
  consent: { version: string; at: number } | null;
  billing: { enabled: boolean; status: "none" | "active" | "past_due"; paidUntil: number };
  pilot: {
    status: "pending" | "approved" | "paused" | "rejected";
    pausedBy: "member" | "admin" | "safety" | null;
    server: string;
    accountId: string;
    riskPct: number;
    tradesToday: number;
    lastLog: { at: number; pair: string; outcome: "placed" | "skipped" | "error"; detail: string }[];
  } | null;
}

const STAGE_TONE: Record<SetupStage, string> = {
  signed_up: "bg-zinc-500/15 text-zinc-300",
  broker_account: "bg-sky-500/15 text-sky-300",
  metaapi_account: "bg-sky-500/15 text-sky-300",
  connected: "bg-emerald-500/15 text-emerald-300",
  ready: "bg-emerald-500/25 text-emerald-200",
  paused: "bg-amber-500/15 text-amber-300",
};

/** The operator's customer list: who signed up, and how far along each is with the broker and MetaApi. */
export default function AdminCustomersPage() {
  const [customers, setCustomers] = useState<Customer[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pilotSwitch, setPilotSwitch] = useState<{ enabled: boolean; keyConfigured: boolean } | null>(null);
  const [switchMessage, setSwitchMessage] = useState<string | null>(null);

  async function togglePilotSwitch() {
    if (!pilotSwitch) return;
    const next = !pilotSwitch.enabled;
    if (next && !window.confirm("Turn the member demo pilot ON? Approved members' demo accounts will start receiving copies of the London and Tokyo breakouts.")) return;
    setSwitchMessage(null);
    const res = await fetch("/api/admin/pilot", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: next }) });
    const json = (await res.json().catch(() => ({}))) as { message?: string };
    if (res.ok) setPilotSwitch({ ...pilotSwitch, enabled: next });
    else setSwitchMessage(json.message ?? "Could not change the switch.");
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/admin/pilot", { cache: "no-store" });
        if (res.ok && !cancelled) setPilotSwitch((await res.json()) as { enabled: boolean; keyConfigured: boolean });
      } catch {
        /* the switch just stays hidden */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await fetch("/api/admin/customers", { cache: "no-store" });
        if (!res.ok) throw new Error(`Could not load customers (${res.status}).`);
        const json = (await res.json()) as { customers: Customer[] };
        if (!cancelled) {
          setCustomers(json.customers);
          setError(null);
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Could not load customers.");
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main className="min-h-dvh bg-zinc-950 p-5 text-zinc-100">
      <div className="mx-auto w-full max-w-4xl">
        <Link href="/dashboard" className="text-xs text-sky-400 hover:underline">
          ← Dashboard
        </Link>
        <h1 className="mt-3 text-xl font-semibold">Customers</h1>
        <p className="mt-1 text-sm text-zinc-500">
          Track how far each customer is with their broker account and MetaApi. This list is for your notes only: it does not connect or trade
          anything.
        </p>
        <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
          Never type a customer&apos;s broker password, trading password or MetaApi token here. The notes are plain text. The form refuses anything
          that looks like a token.
        </div>

        {pilotSwitch && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-violet-500/30 bg-violet-500/5 p-3 text-xs">
            <div className="text-zinc-300">
              <strong>Member demo pilot:</strong> {pilotSwitch.enabled ? "ON" : "OFF"}. Copies your London and Tokyo breakouts to approved members&apos; <em>demo</em> accounts only.
              {!pilotSwitch.keyConfigured && <span className="ml-1 text-amber-300">MEMBER_CRED_KEY is not set on the server, so the pilot cannot start.</span>}
            </div>
            <button
              type="button"
              onClick={togglePilotSwitch}
              className={`rounded-md border px-3 py-1.5 font-semibold ${
                pilotSwitch.enabled ? "border-rose-500/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20" : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
              }`}
            >
              {pilotSwitch.enabled ? "Turn OFF (stops all copying)" : "Turn ON"}
            </button>
            {switchMessage && <p className="w-full text-rose-400">{switchMessage}</p>}
          </div>
        )}

        {error && <p className="mt-4 text-sm text-rose-400">{error}</p>}
        {!customers && !error && <p className="mt-4 text-sm text-zinc-500">Loading…</p>}
        {customers && customers.length === 0 && <p className="mt-4 text-sm text-zinc-500">No customers have signed up yet.</p>}

        <ul className="mt-4 flex flex-col gap-3">
          {customers?.map((c) => (
            <CustomerCard key={c.id} customer={c} onDeleted={(id) => setCustomers((list) => list?.filter((x) => x.id !== id) ?? null)} />
          ))}
        </ul>
      </div>
    </main>
  );
}

function CustomerCard({ customer, onDeleted }: { customer: Customer; onDeleted: (id: string) => void }) {
  const [disabled, setDisabled] = useState(customer.setup.disabled);
  const [pilotStatus, setPilotStatus] = useState(customer.pilot?.status ?? null);
  const [stage, setStage] = useState<SetupStage>(customer.setup.stage);
  const [tier, setTier] = useState<SetupTier>(customer.setup.tier);
  const [broker, setBroker] = useState(customer.setup.broker);
  const [contact, setContact] = useState(customer.setup.contact);
  const [notes, setNotes] = useState(customer.setup.notes);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function save() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/admin/customers/${customer.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stage, tier, broker, contact, notes }),
      });
      const json = (await res.json()) as { message?: string };
      setMessage(res.ok ? { ok: true, text: "Saved." } : { ok: false, text: json.message ?? "Could not save." });
    } catch {
      setMessage({ ok: false, text: "Network error." });
    } finally {
      setBusy(false);
    }
  }

  /** Approve, pause, resume or reject a member's demo connection. */
  async function pilotAction(action: "approve" | "pause" | "resume" | "reject") {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/admin/customers/${customer.id}/pilot`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = (await res.json()) as { message?: string; status?: "pending" | "approved" | "paused" | "rejected" };
      if (res.ok && json.status) {
        setPilotStatus(json.status);
        setMessage({ ok: true, text: `Demo pilot: ${json.status}.` });
      } else setMessage({ ok: false, text: json.message ?? "Could not change this." });
    } catch {
      setMessage({ ok: false, text: "Network error." });
    } finally {
      setBusy(false);
    }
  }

  /** Gives the customer free paid days (a pilot member, a gift). Works whether or not billing is switched on yet. */
  async function giveDays() {
    const typed = window.prompt(`How many free days for ${customer.email}? (1 to 365)`, "30");
    if (!typed) return;
    const days = Number(typed);
    if (!Number.isInteger(days) || days < 1 || days > 365) {
      setMessage({ ok: false, text: "Enter a whole number of days from 1 to 365." });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/admin/customers/${customer.id}/grant`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ days }),
      });
      const json = (await res.json()) as { message?: string; paidUntil?: number };
      setMessage(res.ok ? { ok: true, text: `Paid until ${new Date(json.paidUntil ?? 0).toLocaleDateString()}.` } : { ok: false, text: json.message ?? "Could not grant." });
    } catch {
      setMessage({ ok: false, text: "Network error." });
    } finally {
      setBusy(false);
    }
  }

  /** Deactivate or reactivate. Deactivating signs the customer out everywhere straight away. */
  async function toggleDisabled() {
    const next = !disabled;
    if (next && !window.confirm(`Deactivate ${customer.email}? They will be signed out and cannot sign in until you reactivate them.`)) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/admin/customers/${customer.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ disabled: next }),
      });
      const json = (await res.json()) as { message?: string };
      if (res.ok) {
        setDisabled(next);
        setMessage({ ok: true, text: next ? "Deactivated." : "Reactivated." });
      } else setMessage({ ok: false, text: json.message ?? "Could not change this." });
    } catch {
      setMessage({ ok: false, text: "Network error." });
    } finally {
      setBusy(false);
    }
  }

  async function resendVerification() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/admin/customers/${customer.id}/resend-verification`, { method: "POST" });
      const json = (await res.json()) as { message?: string };
      setMessage(res.ok ? { ok: true, text: "Verification email sent." } : { ok: false, text: json.message ?? "Could not send." });
    } catch {
      setMessage({ ok: false, text: "Network error." });
    } finally {
      setBusy(false);
    }
  }

  /** Permanent. A VIP account is refused by the server; the confirm box makes you type DELETE. */
  async function remove() {
    const typed = window.prompt(`This permanently deletes ${customer.email} and all their data. Type DELETE to confirm.`);
    if (typed !== "DELETE") return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/admin/customers/${customer.id}`, { method: "DELETE" });
      const json = (await res.json()) as { message?: string };
      if (res.ok) onDeleted(customer.id);
      else setMessage({ ok: false, text: json.message ?? "Could not delete." });
    } catch {
      setMessage({ ok: false, text: "Network error." });
    } finally {
      setBusy(false);
    }
  }

  const input = "w-full rounded-md border border-white/10 bg-zinc-800 px-2.5 py-1.5 text-sm outline-none focus:border-zinc-500";

  return (
    <li className="rounded-xl border border-white/10 bg-zinc-900 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-sm font-semibold">{customer.name ?? customer.email}</div>
          <div className="text-xs text-zinc-500">
            {customer.name ? `${customer.email} · ` : ""}joined {new Date(customer.createdAt).toLocaleDateString()}
          </div>
        </div>
        <div className="flex items-center gap-1.5 text-[11px] font-semibold">
          <span className={`rounded-full px-2 py-0.5 ${customer.emailVerified ? "bg-emerald-500/15 text-emerald-400" : "bg-amber-500/15 text-amber-400"}`}>
            {customer.emailVerified ? "Email verified" : "Email not verified"}
          </span>
          {customer.googleLinked && <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-sky-400">Google</span>}
          {customer.billing.enabled && tier !== "vip" && (
            <span
              className={`rounded-full px-2 py-0.5 ${
                customer.billing.status === "active" ? "bg-emerald-500/15 text-emerald-400" : customer.billing.status === "past_due" ? "bg-rose-500/15 text-rose-300" : "bg-zinc-500/15 text-zinc-300"
              }`}
            >
              {customer.billing.status === "active" ? `Paid until ${new Date(customer.billing.paidUntil).toLocaleDateString()}` : customer.billing.status === "past_due" ? "Payment overdue" : "Not paid"}
            </span>
          )}
          {disabled && <span className="rounded-full bg-rose-500/20 px-2 py-0.5 text-rose-300">Deactivated</span>}
          {tier === "vip" && <span className="rounded-full bg-violet-500/20 px-2 py-0.5 text-violet-300">VIP</span>}
          <span className={`rounded-full px-2 py-0.5 ${STAGE_TONE[stage]}`}>{SETUP_STAGE_LABEL[stage]}</span>
        </div>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-4">
        <label className="flex flex-col gap-1 text-xs text-zinc-400">
          Tier
          <select className={input} value={tier} onChange={(e) => setTier(e.target.value as SetupTier)}>
            {SETUP_TIERS.map((t) => (
              <option key={t} value={t}>
                {SETUP_TIER_LABEL[t]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-zinc-400">
          Stage
          <select className={input} value={stage} onChange={(e) => setStage(e.target.value as SetupStage)}>
            {SETUP_STAGES.map((s) => (
              <option key={s} value={s}>
                {SETUP_STAGE_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-zinc-400">
          Broker (name only)
          <input className={input} value={broker} maxLength={60} onChange={(e) => setBroker(e.target.value)} placeholder="e.g. EBC" />
        </label>
        <label className="flex flex-col gap-1 text-xs text-zinc-400">
          How to reach them
          <input className={input} value={contact} maxLength={120} onChange={(e) => setContact(e.target.value)} placeholder="phone or WhatsApp" />
        </label>
      </div>
      <label className="mt-3 flex flex-col gap-1 text-xs text-zinc-400">
        Notes (no passwords or tokens)
        <textarea className={`${input} min-h-20`} value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} />
      </label>

      <div className="mt-3 flex items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={busy}
          className="rounded-md bg-sky-600 px-3 py-1.5 text-sm font-semibold text-white transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy ? "Saving…" : "Save"}
        </button>
        {message && <span className={`text-xs ${message.ok ? "text-emerald-400" : "text-rose-400"}`}>{message.text}</span>}
        {customer.setup.updatedAt > 0 && <span className="text-[11px] text-zinc-600">updated {new Date(customer.setup.updatedAt).toLocaleString()}</span>}
      </div>

      {customer.pilot && (
        <div className="mt-3 rounded-lg border border-violet-500/20 bg-violet-500/5 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-zinc-300">
              <strong>Demo pilot:</strong> {pilotStatus}
              {pilotStatus === "paused" && customer.pilot.pausedBy ? ` (by ${customer.pilot.pausedBy})` : ""} · {customer.pilot.server} · account {customer.pilot.accountId} · risk{" "}
              {customer.pilot.riskPct}% · trades today {customer.pilot.tradesToday}
            </div>
            <div className="flex gap-1.5">
              {(pilotStatus === "pending" || pilotStatus === "rejected") && (
                <button type="button" disabled={busy} onClick={() => pilotAction("approve")} className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-60">
                  Approve
                </button>
              )}
              {pilotStatus === "paused" && (
                <button type="button" disabled={busy} onClick={() => pilotAction("resume")} className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-60">
                  Resume
                </button>
              )}
              {pilotStatus === "approved" && (
                <button type="button" disabled={busy} onClick={() => pilotAction("pause")} className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-amber-300 hover:bg-amber-500/20 disabled:opacity-60">
                  Pause
                </button>
              )}
              {pilotStatus === "pending" && (
                <button type="button" disabled={busy} onClick={() => pilotAction("reject")} className="rounded-md border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-rose-300 hover:bg-rose-500/20 disabled:opacity-60">
                  Reject
                </button>
              )}
            </div>
          </div>
          {customer.pilot.lastLog.length > 0 && (
            <ul className="mt-2 flex flex-col gap-0.5 text-[11px] text-zinc-500">
              {customer.pilot.lastLog.map((l, i) => (
                <li key={`${l.at}-${i}`}>
                  {new Date(l.at).toLocaleString()} · {l.pair} · {l.outcome} · {l.detail}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/5 pt-3 text-xs">
        {!customer.emailVerified && (
          <button type="button" onClick={resendVerification} disabled={busy} className="rounded-md border border-white/10 bg-zinc-800 px-2.5 py-1 text-zinc-300 hover:bg-zinc-700 disabled:opacity-60">
            Resend verification email
          </button>
        )}
        <button type="button" onClick={giveDays} disabled={busy} className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-60">
          Give free days
        </button>
        <button type="button" onClick={toggleDisabled} disabled={busy} className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-amber-300 hover:bg-amber-500/20 disabled:opacity-60">
          {disabled ? "Reactivate" : "Deactivate"}
        </button>
        <button
          type="button"
          onClick={remove}
          disabled={busy || tier === "vip"}
          title={tier === "vip" ? "A VIP account cannot be deleted. Change its tier first." : undefined}
          className="rounded-md border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-rose-300 hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Delete
        </button>
        <span className="ml-auto text-[11px] text-zinc-600">
          {customer.consent ? `Agreed to terms ${new Date(customer.consent.at).toLocaleDateString()} (${customer.consent.version})` : "No terms agreement on record (signed up before the box existed)"}
        </span>
      </div>
    </li>
  );
}
