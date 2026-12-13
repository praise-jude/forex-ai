import type { Metadata } from "next";
import Link from "next/link";
import { SITE_DESCRIPTION, SITE_NAME, SITE_TITLE, SITE_URL } from "@/lib/site";

// The one public, indexable page: proxy.ts leaves "/" open (and sends an already
// signed-in operator straight to /dashboard). It must never show trading data.

export const metadata: Metadata = {
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    url: "/",
    siteName: SITE_NAME,
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    locale: "en_NG",
  },
  twitter: { card: "summary_large_image" },
};

const FEATURES = [
  {
    title: "Watches the market",
    text: "Software follows major currency pairs and oil, and looks for trade setups as prices move.",
  },
  {
    title: "Shares trade ideas",
    text: "A free-to-create account gives a read-only view of trade ideas, prices and market news, plus a guide to setting up a broker account.",
  },
  {
    title: "Limits the risk",
    text: "The autopilot sizes each position from the account balance. A daily loss limit and an emergency stop can halt new trades.",
  },
  {
    title: "Keeps you in charge",
    text: "Your broker account stays yours, and we never need your broker password. Creating an account here does not place any trades.",
  },
];

const QUESTIONS = [
  {
    q: "Who is Forex AI for?",
    a: "Adults who trade, or are learning to trade, forex and oil and want to see what the software is seeing. You must follow the rules that apply where you live.",
  },
  {
    q: "How do I get started?",
    a: "Create an account with your email address or Google, agree to the terms, privacy policy and risk warning, then follow the setup guide.",
  },
  {
    q: "What does it cost?",
    a: "If a fee applies, you are shown it before you pay. Your broker and any connection service may charge their own costs. See the terms of service.",
  },
  {
    q: "Does it guarantee profit?",
    a: "No. Trade ideas are information only, not financial advice. Forex and oil trading carry a substantial risk of loss.",
  },
];

const LINKS = [
  { href: "/legal/terms", label: "Terms" },
  { href: "/legal/privacy", label: "Privacy" },
  { href: "/legal/risk", label: "Risk warning" },
  { href: "/download", label: "Android app" },
  { href: "/dashboard", label: "Owner sign in" },
];

const STRUCTURED_DATA = {
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "Organization", "@id": `${SITE_URL}/#organization`, name: SITE_NAME, url: SITE_URL, logo: `${SITE_URL}/icon-512` },
    {
      "@type": "WebSite",
      name: SITE_NAME,
      url: SITE_URL,
      description: SITE_DESCRIPTION,
      publisher: { "@id": `${SITE_URL}/#organization` },
    },
  ],
};

export default function Home() {
  return (
    <main className="min-h-dvh bg-zinc-950 px-5 py-10 text-zinc-100">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(STRUCTURED_DATA) }} />
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-10">
        <header className="flex flex-col gap-4">
          <h1 className="text-3xl font-semibold">Forex AI: a forex autopilot and trading assistant</h1>
          <p className="text-zinc-400">
            Forex AI reads live market prices, looks for trade setups and explains what it sees, with the risk of each idea
            spelled out: where to enter, where to stop and where to take profit.
          </p>
          <div className="flex flex-wrap gap-3">
            <Link href="/account/signup" prefetch={false} className="rounded-md bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-500">
              Create an account
            </Link>
            <Link href="/account/signin" prefetch={false} className="rounded-md border border-white/10 bg-zinc-800 px-4 py-2 text-sm text-zinc-200 hover:bg-zinc-700">
              Sign in
            </Link>
          </div>
        </header>

        <section className="flex flex-col gap-4">
          <h2 className="text-xl font-semibold">What it does</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {FEATURES.map((feature) => (
              <div key={feature.title} className="rounded-xl border border-white/10 bg-zinc-900 p-4">
                <h3 className="font-semibold">{feature.title}</h3>
                <p className="mt-1 text-sm text-zinc-400">{feature.text}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="flex flex-col gap-4">
          <h2 className="text-xl font-semibold">Common questions</h2>
          {QUESTIONS.map((item) => (
            <div key={item.q}>
              <h3 className="font-semibold">{item.q}</h3>
              <p className="mt-1 text-sm text-zinc-400">{item.a}</p>
            </div>
          ))}
        </section>

        <footer className="flex flex-col gap-3 border-t border-white/10 pt-4 text-xs text-zinc-500">
          <nav className="flex flex-wrap gap-4 text-sky-400">
            {LINKS.map((link) => (
              <Link key={link.href} href={link.href} prefetch={false} className="hover:underline">
                {link.label}
              </Link>
            ))}
          </nav>
          <p>
            Nothing on this page is financial advice or an offer to invest. Trading involves substantial risk, and losses
            can occur.
          </p>
        </footer>
      </div>
    </main>
  );
}
