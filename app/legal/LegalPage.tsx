import Link from "next/link";
import type { ReactNode } from "react";
import { LEGAL_VERSION } from "@/lib/account/legal";
import { SupportLine } from "@/app/account/SupportLine";

/** Shared frame for the terms, privacy policy and risk warning. */
export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="min-h-dvh bg-zinc-950 p-5 text-zinc-100">
      <div className="mx-auto w-full max-w-2xl">
        <nav className="flex flex-wrap gap-4 text-xs text-sky-400">
          <Link href="/account/signup" className="hover:underline">
            ← Back to sign up
          </Link>
          <Link href="/legal/terms" className="hover:underline">
            Terms
          </Link>
          <Link href="/legal/privacy" className="hover:underline">
            Privacy
          </Link>
          <Link href="/legal/risk" className="hover:underline">
            Risk warning
          </Link>
        </nav>

        <div className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
          <strong>Draft wording.</strong> This text is written in plain language to be reviewed by a lawyer before the service charges anyone. It
          is not legal advice. Version {LEGAL_VERSION}.
        </div>

        <h1 className="mt-5 text-xl font-semibold">{title}</h1>
        <div className="mt-4 flex flex-col gap-4 text-sm leading-relaxed text-zinc-300">{children}</div>
        <SupportLine className="mt-8" />
      </div>
    </main>
  );
}

export function Section({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="font-semibold text-zinc-100">{heading}</h2>
      <div className="mt-1 flex flex-col gap-2">{children}</div>
    </section>
  );
}
