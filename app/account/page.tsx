import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionCookie } from "@/lib/account/sessionCookie";
import { getSessionUserId } from "@/lib/account/sessions";
import { findUserById } from "@/lib/account/users";
import { isCustomerDisabled } from "@/lib/account/customerSetup";
import { SupportLine } from "./SupportLine";
import { CustomerSignals } from "./CustomerSignals";
import { SignOutButton } from "./SignOutButton";
import { BillingCard } from "./BillingCard";
import { PilotCard } from "./PilotCard";
import { LiveCopyCard } from "./LiveCopyCard";

// The customer's home: who they are, plus a read-only look at trade ideas, prices and news.
// Customers never see the operator's trades, balances or controls (see lib/account/customerView.ts).
export default async function AccountPage({ searchParams }: { searchParams: Promise<{ paid?: string }> }) {
  const { paid } = await searchParams;
  const rawToken = await getSessionCookie();
  const userId = rawToken ? await getSessionUserId(rawToken) : null;
  if (!userId) redirect("/account/signin");

  const user = await findUserById(userId);
  if (!user || (await isCustomerDisabled(userId))) redirect("/account/signin");

  return (
    <main className="min-h-dvh bg-zinc-950 p-5 text-zinc-100">
      <div className="mx-auto w-full max-w-3xl">
        <div className="rounded-xl border border-white/10 bg-zinc-900 p-5">
          <h1 className="text-lg font-semibold">Welcome, {user.name ?? user.email}</h1>
          <p className="mt-1 text-sm text-zinc-500">{user.email}</p>

          <div className="mt-3 flex items-center gap-2 text-xs">
            <span
              className={`rounded-full px-2.5 py-1 font-semibold ${
                user.emailVerifiedAt ? "bg-emerald-500/15 text-emerald-400" : "bg-amber-500/15 text-amber-400"
              }`}
            >
              {user.emailVerifiedAt ? "Email verified" : "Email not verified"}
            </span>
            {user.googleSub && <span className="rounded-full bg-sky-500/15 px-2.5 py-1 font-semibold text-sky-400">Google linked</span>}
          </div>
          <Link
            href="/account/setup"
            className="mt-4 block rounded-md border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-center text-sm font-medium text-sky-300 transition hover:bg-sky-500/20"
          >
            Setup guide: broker and MetaApi
          </Link>
          <SignOutButton />
        </div>

        <BillingCard justPaid={paid === "1"} />
        <PilotCard />
        <LiveCopyCard />
        <CustomerSignals />
        <SupportLine className="mt-6" />
        <p className="mt-2 text-[11px] text-zinc-600">
          <Link href="/legal/terms" className="hover:underline">
            Terms
          </Link>{" "}
          ·{" "}
          <Link href="/legal/privacy" className="hover:underline">
            Privacy
          </Link>{" "}
          ·{" "}
          <Link href="/legal/risk" className="hover:underline">
            Risk warning
          </Link>
        </p>
      </div>
    </main>
  );
}
