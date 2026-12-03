import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionCookie } from "@/lib/account/sessionCookie";
import { getSessionUserId } from "@/lib/account/sessions";
import { isCustomerDisabled } from "@/lib/account/customerSetup";
import { SupportLine } from "../SupportLine";

// A plain guide for members: how a broker account and a MetaApi account fit together. Information
// only -- nothing on this page collects a password, token or account number, and connecting a member's
// account to the autopilot is not offered yet (the page says so up front).
export default async function SetupGuidePage() {
  const rawToken = await getSessionCookie();
  const userId = rawToken ? await getSessionUserId(rawToken) : null;
  if (!userId || (await isCustomerDisabled(userId))) redirect("/account/signin");

  return (
    <main className="min-h-dvh bg-zinc-950 p-5 text-zinc-100">
      <div className="mx-auto w-full max-w-2xl">
        <Link href="/account" className="text-xs text-sky-400 hover:underline">
          ← Back to my account
        </Link>
        <h1 className="mt-3 text-xl font-semibold">How to get ready to trade: broker and MetaApi</h1>

        <div className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
          <strong>Not available yet:</strong> connecting your own account to the autopilot is not open. This guide shows what you will need
          so you can get ready. For now, the trade ideas on your account page are information only, and nothing trades for you.
        </div>

        <ol className="mt-5 flex flex-col gap-5 text-sm leading-relaxed text-zinc-300">
          <li>
            <h2 className="font-semibold text-zinc-100">1. Open a broker account that uses MetaTrader 5</h2>
            <p className="mt-1">
              Pick a regulated broker that offers MT5 (the autopilot owner uses EBC). Start with a <strong>demo account</strong>: it uses
              pretend money and behaves like the real one. Write down three things from the broker: your <strong>login number</strong>, your
              <strong> trading password</strong>, and the <strong>server name</strong> (for example, a name ending in &quot;-Demo&quot; or &quot;-Live01&quot;).
            </p>
          </li>
          <li>
            <h2 className="font-semibold text-zinc-100">2. Check the login works in MetaTrader 5</h2>
            <p className="mt-1">
              Install MetaTrader 5 on your phone or computer and log in with those details. If you cannot log in there, nothing else will work.
              Fix it with your broker first.
            </p>
          </li>
          <li>
            <h2 className="font-semibold text-zinc-100">3. Create a MetaApi account</h2>
            <p className="mt-1">
              MetaApi (metaapi.cloud) is the service that connects software to your MT5 account. Sign up on their site, then add your MT5
              account there with your login, trading password and server name. Do this only on MetaApi&apos;s own website.
            </p>
          </li>
          <li>
            <h2 className="font-semibold text-zinc-100">4. Wait for it to show Connected</h2>
            <p className="mt-1">
              In your MetaApi dashboard the account should show <strong>Deployed</strong> and <strong>Connected</strong>. If it stays
              Disconnected, re-check the server name and password in MT5 first. Do not keep retrying wrong passwords: MetaApi locks an account for
              about an hour after repeated failures.
            </p>
          </li>
        </ol>

        <section className="mt-6 rounded-lg border border-white/10 bg-zinc-900 p-4 text-sm leading-relaxed text-zinc-300">
          <h2 className="font-semibold text-zinc-100">What it costs</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>
              <strong>MetaApi</strong> charges for each account you connect. You pay MetaApi directly; see the current plans on their pricing
              page, because they change.
            </li>
            <li>
              <strong>Your broker</strong> may charge spreads or commission on every trade.
            </li>
            <li>
              Any monthly fee for hosting or for this service will be shown to you and confirmed <strong>before</strong> you are asked to pay
              anything. There is no charge today.
            </li>
          </ul>
        </section>

        <section className="mt-4 rounded-lg border border-rose-500/30 bg-rose-500/10 p-4 text-sm leading-relaxed text-rose-100">
          <h2 className="font-semibold">Stay safe</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>Never send your MT5 trading password to anyone, in any message, including to us.</li>
            <li>Start on a demo account and watch it for a few weeks before using real money.</li>
            <li>Only risk money you can afford to lose. Forex and oil can lose money quickly, and no strategy is guaranteed to win.</li>
            <li>Always use a stop loss.</li>
          </ul>
        </section>

        <SupportLine className="mt-6" />
      </div>
    </main>
  );
}
