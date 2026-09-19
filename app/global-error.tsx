"use client";

import { useEffect } from "react";

/**
 * Same purpose as app/error.tsx, but for the rarer case of an exception in the root
 * layout itself (outside the boundary that error.tsx alone catches) -- Next.js requires
 * this to render its own complete <html>/<body>, since it replaces the whole app shell.
 * See app/error.tsx's own doc comment for why this exists at all.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("[app/global-error.tsx] uncaught root layout error:", error);
  }, [error]);

  return (
    <html lang="en">
      <body style={{ margin: 0, background: "#09090b", color: "#f4f4f5" }}>
        <div style={{ display: "flex", minHeight: "100vh", alignItems: "center", justifyContent: "center", padding: 24 }}>
          <div style={{ maxWidth: 360, textAlign: "center", fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif" }}>
            <p style={{ fontSize: 40, marginBottom: 12 }}>⚠️</p>
            <h1 style={{ fontSize: 17, fontWeight: 700, margin: "0 0 8px" }}>Something went wrong</h1>
            <p style={{ fontSize: 13, lineHeight: 1.5, color: "#a1a1aa", margin: "0 0 20px" }}>
              The dashboard hit an unexpected error loading. Your account and any open trades are unaffected.
            </p>
            <button
              type="button"
              onClick={reset}
              style={{
                width: "100%",
                marginBottom: 8,
                borderRadius: 10,
                border: "none",
                background: "#0ea5e9",
                color: "#fff",
                fontSize: 14,
                fontWeight: 600,
                padding: "10px 16px",
                cursor: "pointer",
              }}
            >
              Try again
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              style={{
                width: "100%",
                borderRadius: 10,
                border: "1px solid rgba(255,255,255,0.1)",
                background: "#18181b",
                color: "#d4d4d8",
                fontSize: 14,
                fontWeight: 600,
                padding: "10px 16px",
                cursor: "pointer",
              }}
            >
              Reload page
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}
