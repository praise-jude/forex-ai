"use client";

import { useCallback, useEffect, useState } from "react";
import { ShareButton } from "./ShareButton";

interface LiveState {
  available: boolean;
  connected: boolean;
  status: "pending" | "approved" | "paused" | "rejected" | null;
  pausedBy: "member" | "admin" | "safety" | null;
  accountId: string | null;
  tokenLast4: string | null;
  server: string | null;
  riskPct: number | null;
  tradesToday: number;
  limits: { maxRiskPct: number; maxTradesPerDay: number; dailyLossHaltPct: number };
  demoTrialDone: boolean;
  demoTrialNeeded: number;
  log: { at: number; pair: string; outcome: "placed" | "skipped" | "error"; detail: string }[];
}

const STATUS_TEXT: Record<string, string> = {
  pending: "Waiting for the owner to approve. Nothing is copied yet.",
  approved: "Active. The owner's London and Tokyo breakouts are copied to your live account while the owner is trading live.",
  paused: "Paused. Nothing is copied.",
  rejected: "Not approved.",
};

/** Live copy trading on the member's OWN real account: connect, see status, pause, disconnect, share. */
export function LiveCopyCard() {
  const [state, setState] = useState<LiveState | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [accountId, setAccountId] = useState("");
  const [token, setToken] = useState("");
  const [region, setRegion] = useState("london");
  const [riskPct, setRiskPct] = useState("0.25");
  const [ack, setAck] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/account/live-copy", { cache: "no-store" });
      if (res.ok) setState((await res.json()) as LiveState);
    } catch {
      /* the card stays hidden */
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/account/live-copy", { cache: "no-store" });
        if (res.ok && !cancelled) setState((await res.json()) as LiveState);
      } catch {
        /* the card stays hidden */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function send(url: string, init: RequestInit, done: string) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(url, init);
      const json = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) setMessage({ ok: false, text: json.message ?? "Something went wrong." });
      else {
        setMessage({ ok: true, text: done });
        setToken(""); // never keep the token in the page after sending it
        await load();
      }
    } catch {
      setMessage({ ok: false, text: "Network error. Try again." });
    } finally {
      setBusy(false);
    }
  }

  if (!state || (!state.available && !state.connected)) return null;
  const input = "w-full rounded-md border border-white/10 bg-zinc-800 px-2.5 py-1.5 text-sm outline-none focus:border-zinc-500";
  const json = { "Content-Type": "application/json" };

  return (
    <section className="mt-4 rounded-lg border border-rose-500/30 bg-rose-500/5 p-4 text-sm">
      <div className="flex items-start justify-between gap-2">
        <h2 className="font-semibold text-zinc-100">Live copy trading</h2>
        <ShareButton />
      </div>
      <p className="mt-1 text-xs leading-relaxed text-zinc-400">
        Your own <strong>live</strong> MetaApi account follows the autopilot&apos;s London and Tokyo breakouts, sized from your own balance. <strong>This is real
        money and you can lose it.</strong> Limits: risk at most {state.limits.maxRiskPct}% per trade, {state.limits.maxTradesPerDay} trades a day, and copying stops for the day after a{" "}
        {state.limits.dailyLossHaltPct}% drop. A service fee of 20% of the profit made by copied trades is settled each month.
      </p>

      {!state.connected ? (
        !state.demoTrialDone ? (
          <p className="mt-3 text-xs text-amber-300">
            Try the demo pilot first. At least {state.demoTrialNeeded} copied demo trades are needed before you can connect a live account.
          </p>
        ) : (
          <form
            className="mt-3 flex flex-col gap-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              void send(
                "/api/account/live-copy",
                { method: "POST", headers: json, body: JSON.stringify({ accountId, token, region, riskPct: Number(riskPct), acknowledgeRisk: ack }) },
                "Connected. Waiting for the owner to approve it."
              );
            }}
          >
            <label className="flex flex-col gap-1 text-xs text-zinc-400">
              MetaApi account id of your LIVE account
              <input className={input} value={accountId} onChange={(e) => setAccountId(e.target.value)} required placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" />
            </label>
            <label className="flex flex-col gap-1 text-xs text-zinc-400">
              MetaApi token for THIS account only
              <input className={input} type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} required />
              <span className="text-[11px] text-zinc-500">Create a new token on MetaApi limited to this one account. Never share your broker password.</span>
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="flex flex-col gap-1 text-xs text-zinc-400">
                Region
                <select className={input} value={region} onChange={(e) => setRegion(e.target.value)}>
                  <option value="london">London</option>
                  <option value="new-york">New York</option>
                  <option value="singapore">Singapore</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs text-zinc-400">
                Risk per trade (% of balance, max {state.limits.maxRiskPct})
                <input className={input} type="number" min={0.1} max={state.limits.maxRiskPct} step={0.05} value={riskPct} onChange={(e) => setRiskPct(e.target.value)} />
              </label>
            </div>
            <label className="flex items-start gap-2 text-xs leading-relaxed text-zinc-300">
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5" />
              <span>I understand this trades my real money, losses are possible, past results do not promise future results, and I agree to the 20% monthly service fee on copied profits.</span>
            </label>
            <button
              type="submit"
              disabled={busy || !ack}
              className="rounded-md bg-rose-600 px-3 py-2 text-sm font-semibold text-white transition hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy ? "Checking…" : "Connect live account"}
            </button>
          </form>
        )
      ) : (
        <div className="mt-3 flex flex-col gap-2">
          <div className="text-xs text-zinc-300">
            Account …{state.accountId?.replace("…", "")} on <strong>{state.server}</strong> · token ending {state.tokenLast4} · risk {state.riskPct}% · trades today {state.tradesToday}
          </div>
          <div className="text-xs text-zinc-400">
            {STATUS_TEXT[state.status ?? "pending"]}
            {state.status === "paused" && state.pausedBy === "safety" && " The safety check paused it (see the log below)."}
            {state.status === "paused" && state.pausedBy === "admin" && " The service owner paused it."}
          </div>
          <div className="flex flex-wrap gap-2">
            {state.status === "approved" && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void send("/api/account/live-copy/pause", { method: "POST", headers: json, body: JSON.stringify({ paused: true }) }, "Paused.")}
                className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs text-amber-300 hover:bg-amber-500/20 disabled:opacity-60"
              >
                Pause copying
              </button>
            )}
            {state.status === "paused" && state.pausedBy === "member" && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void send("/api/account/live-copy/pause", { method: "POST", headers: json, body: JSON.stringify({ paused: false }) }, "Resumed.")}
                className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-60"
              >
                Resume
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (window.confirm("Disconnect your live account and delete the stored token?")) void send("/api/account/live-copy", { method: "DELETE" }, "Disconnected. Your token was deleted.");
              }}
              className="rounded-md border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-xs text-rose-300 hover:bg-rose-500/20 disabled:opacity-60"
            >
              Disconnect
            </button>
          </div>
          {state.log.length > 0 && (
            <ul className="mt-1 flex flex-col gap-0.5 text-[11px] text-zinc-500">
              {state.log.map((l, i) => (
                <li key={`${l.at}-${i}`}>
                  {new Date(l.at).toLocaleString()} · {l.pair} · <span className={l.outcome === "placed" ? "text-emerald-400" : l.outcome === "error" ? "text-rose-400" : "text-zinc-400"}>{l.outcome}</span> · {l.detail}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {message && <p className={`mt-2 text-xs ${message.ok ? "text-emerald-400" : "text-rose-400"}`}>{message.text}</p>}
    </section>
  );
}
