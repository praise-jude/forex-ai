"use client";

import { useEffect } from "react";

/**
 * Real, confirmed gap (2026-09-19): this app had NO error boundary anywhere in the App
 * Router -- any uncaught exception while rendering the live dashboard tree (which stays
 * mounted and reacting to a live SSE stream throughout a trade placement) fell through
 * to Next.js's bare, unstyled default error screen. That screen offers no real recovery
 * affordance beyond a hard browser reload -- which is exactly the action that feeds
 * into the service worker's own navigation-retry/offline-fallback chain (see
 * public/sw.js) that produces the operator-reported "this page couldn't load" browser
 * error. This never CAUSES that error by itself; it removes one real reason an operator
 * would reach for a hard reload in the first place, by offering a soft in-app recovery
 * (reset(), a plain re-render with no navigation at all) as the first, more prominent
 * option.
 */
export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("[app/error.tsx] uncaught render error:", error);
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-zinc-950 p-6 text-zinc-100">
      <div className="max-w-sm text-center">
        <p className="mb-3 text-4xl">⚠️</p>
        <h1 className="mb-2 text-base font-bold">Something went wrong</h1>
        <p className="mb-5 text-sm leading-relaxed text-zinc-400">
          A part of the dashboard hit an unexpected error. Your account and any open trades are unaffected -- this is
          only a display problem.
        </p>
        <button
          type="button"
          onClick={reset}
          className="mb-2 w-full rounded-lg bg-sky-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-sky-400"
        >
          Try again
        </button>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="w-full rounded-lg border border-white/10 bg-zinc-900 px-4 py-2.5 text-sm font-semibold text-zinc-300 transition hover:bg-zinc-800"
        >
          Reload page
        </button>
      </div>
    </div>
  );
}
