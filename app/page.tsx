import type { Metadata } from "next";
import Link from "next/link";
import {
  CONTACT_EMAIL,
  CONTACT_WHATSAPP,
  CONTACT_WHATSAPP_DISPLAY,
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_TITLE,
  SITE_URL,
} from "@/lib/site";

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
    edge: "border-sky-400",
    text: "Software follows major currency pairs and oil, and looks for trade setups as prices move.",
  },
  {
    title: "Shares trade ideas",
    edge: "border-emerald-400",
    text: "A free-to-create account gives a read-only view of trade ideas, prices and market news, plus a guide to setting up a broker account.",
  },
  {
    title: "Limits the risk",
    edge: "border-rose-400",
    text: "The autopilot sizes each position from the account balance. A daily loss limit and an emergency stop can halt new trades.",
  },
  {
    title: "Keeps you in charge",
    edge: "border-amber-300",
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
  { href: "/login", label: "Owner sign in" },
];

const STRUCTURED_DATA = {
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "Organization", "@id": `${SITE_URL}/#organization`, name: SITE_NAME, url: SITE_URL, logo: `${SITE_URL}/icon-512`,
      email: CONTACT_EMAIL,
      telephone: `+${CONTACT_WHATSAPP}`,
    },
    {
      "@type": "WebSite",
      name: SITE_NAME,
      url: SITE_URL,
      description: SITE_DESCRIPTION,
      publisher: { "@id": `${SITE_URL}/#organization` },
    },
  ],
};

// An illustration of what a trade idea is made of, drawn as [x, high, open, close, low] in
// SVG units (smaller y is a higher price). No instrument or prices: it is not a real trade.
const CANDLES = [
  [18, 150, 162, 186, 196],
  [44, 172, 184, 204, 214],
  [70, 190, 202, 218, 232],
  [96, 196, 220, 206, 236],
  [122, 180, 208, 188, 216],
  [148, 178, 188, 198, 210],
  [174, 150, 196, 160, 204],
  [200, 140, 162, 150, 172],
  [226, 144, 150, 168, 178],
  [252, 112, 166, 122, 172],
  [278, 92, 124, 104, 132],
  [304, 66, 106, 74, 114],
];

const LEVELS = [
  { label: "Target", y: 56, colour: "#34d399" },
  { label: "Entry", y: 150, colour: "#38bdf8" },
  { label: "Stop", y: 242, colour: "#fb7185" },
];

function TradeIdeaChart() {
  return (
    <figure className="rounded-2xl border border-sky-200/15 bg-[#0c1738]/80 p-4 shadow-2xl shadow-sky-950/60">
      <svg viewBox="0 36 400 224" className="h-auto w-full" role="img" aria-label="A price chart with a target above the entry price and a stop below it">
        <rect x="0" y={56} width="330" height={94} fill="#34d399" opacity="0.08" />
        <rect x="0" y={150} width="330" height={92} fill="#fb7185" opacity="0.08" />
        {LEVELS.map((level) => (
          <g key={level.label}>
            <line x1="0" x2="330" y1={level.y} y2={level.y} stroke={level.colour} strokeWidth="1.5" strokeDasharray="6 5" />
            <text x="340" y={level.y + 5} fill={level.colour} fontSize="15" fontWeight="600">
              {level.label}
            </text>
          </g>
        ))}
        {CANDLES.map(([x, high, open, close, low]) => {
          const colour = close < open ? "#34d399" : "#fb7185";
          return (
            <g key={x}>
              <line x1={x} x2={x} y1={high} y2={low} stroke={colour} strokeWidth="2" />
              <rect x={x - 7} y={Math.min(open, close)} width="14" height={Math.abs(open - close)} rx="2" fill={colour} />
            </g>
          );
        })}
      </svg>
      <figcaption className="mt-2 text-xs text-slate-400">How a trade idea is laid out. An illustration, not a real trade.</figcaption>
    </figure>
  );
}

export default function Home() {
  return (
    <main className="min-h-dvh bg-[#081028] bg-[radial-gradient(60rem_36rem_at_8%_-5%,rgba(37,99,235,0.45),transparent),radial-gradient(48rem_32rem_at_105%_18%,rgba(16,185,129,0.22),transparent),linear-gradient(180deg,#0b1740,#081028_45%,#060b1c)] font-sans text-slate-100">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(STRUCTURED_DATA) }} />

      <header className="relative isolate overflow-hidden px-5 pb-16 pt-24 sm:pt-32">
        {/* Decorative only: hidden from screen readers and never in the way of a tap. */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-4 -z-10 select-none text-center text-[clamp(3rem,15.5vw,13rem)] font-bold leading-none tracking-tighter text-sky-200/[0.08]"
        >
          DISCIPLINE
        </span>
        <div className="mx-auto grid w-full max-w-6xl items-center gap-12 lg:grid-cols-[1.1fr_1fr]">
          <div className="flex flex-col gap-5">
            {/* The logo is dark blue and gold, so it sits on a white tile to stay readable on the dark page. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/forex-ai-logo.png" alt="Forex AI" width={1045} height={878} className="h-auto w-48 rounded-2xl bg-white p-3 sm:w-56" />
            <h1 className="text-4xl font-bold leading-[1.1] tracking-tight sm:text-5xl">Forex AI: a forex autopilot and trading assistant</h1>
            <p className="text-xl font-medium text-sky-300">Trade with discipline, not emotion.</p>
            <p className="max-w-xl text-lg leading-relaxed text-slate-300">
              Forex AI reads live market prices, looks for trade setups and explains what it sees, with the risk of each
              idea spelled out: where to enter, where to stop and where to take profit.
            </p>
            <div className="flex flex-wrap gap-3 pt-2">
              <Link href="/account/signup" prefetch={false} className="rounded-lg bg-sky-400 px-6 py-3 font-semibold text-slate-950 hover:bg-sky-300">
                Create an account
              </Link>
              <Link href="/account/signin" prefetch={false} className="rounded-lg border border-sky-200/30 px-6 py-3 font-semibold text-slate-100 hover:bg-white/10">
                Sign in
              </Link>
            </div>
          </div>
          <TradeIdeaChart />
        </div>
      </header>

      <section className="border-y border-sky-200/10 bg-white/[0.04] px-5 py-16">
        <div className="mx-auto w-full max-w-6xl">
          <h2 className="text-2xl font-bold">What it does</h2>
          <div className="mt-8 grid gap-x-12 gap-y-8 sm:grid-cols-2">
            {FEATURES.map((feature) => (
              <div key={feature.title} className={`border-l-4 pl-5 ${feature.edge}`}>
                <h3 className="text-lg font-semibold">{feature.title}</h3>
                <p className="mt-2 leading-relaxed text-slate-300">{feature.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="px-5 py-16">
        <div className="mx-auto w-full max-w-6xl">
          <h2 className="text-2xl font-bold">Common questions</h2>
          <div className="mt-8 grid gap-x-12 gap-y-8 sm:grid-cols-2">
            {QUESTIONS.map((item) => (
              <div key={item.q}>
                <h3 className="font-semibold text-sky-200">{item.q}</h3>
                <p className="mt-2 leading-relaxed text-slate-300">{item.a}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="border-t border-sky-200/10 bg-white/[0.04] px-5 py-16">
        <div className="mx-auto w-full max-w-6xl">
          <h2 className="text-2xl font-bold">Contact us</h2>
          <p className="mt-3 max-w-xl leading-relaxed text-slate-300">
            Questions about an account or getting set up? Message us on WhatsApp or send an email.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <a
              href={`https://wa.me/${CONTACT_WHATSAPP}`}
              target="_blank"
              rel="noreferrer noopener"
              className="rounded-lg bg-emerald-400 px-6 py-3 font-semibold text-slate-950 hover:bg-emerald-300"
            >
              WhatsApp {CONTACT_WHATSAPP_DISPLAY}
            </a>
            <a href={`mailto:${CONTACT_EMAIL}`} className="rounded-lg border border-sky-200/30 px-6 py-3 font-semibold text-slate-100 hover:bg-white/10">
              {CONTACT_EMAIL}
            </a>
          </div>
        </div>
      </section>

      <footer className="border-t border-sky-200/10 px-5 py-8 text-sm text-slate-400">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
          <nav className="flex flex-wrap gap-x-6 gap-y-2 text-sky-300">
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
          <p>Powered by Royalman Digital Concepts</p>
        </div>
      </footer>
    </main>
  );
}
