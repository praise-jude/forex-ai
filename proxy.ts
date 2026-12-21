import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { isAuthorized, unauthorizedResponse } from "@/lib/market/basicAuth";
import { reportFailedDashboardAuth } from "@/lib/market/failedAuthAlert";
import { isValidSessionCookie, SESSION_COOKIE_NAME } from "@/lib/market/dashboardSession";

// Non-sensitive static/PWA plumbing -- no trading data, and keeping these reachable
// without a prompt avoids install-flow/service-worker edge cases. Everything else
// (every other page and /api/* route) is gated.
const PUBLIC_PATHS = new Set([
  "/favicon.ico",
  "/manifest.webmanifest",
  "/sw.js",
  "/icon",
  "/icon-192",
  "/icon-512",
  "/icon-512-maskable",
  "/apple-icon",
  // The Android app's install link (redirects to the newest EAS build, see
  // app/forex-ai.apk/route.ts) and its landing page. The installer carries no secrets
  // and the page shows no trading data -- same tradeoff as the icons above -- and a new
  // device has to be able to fetch the app before it has any way to log in.
  "/forex-ai.apk",
  "/download",
  // The real login page/its submit endpoint -- obviously can't require already being
  // logged in (see dashboardSession.ts's own doc comment for why this exists alongside
  // Basic Auth, not instead of it).
  "/login",
  // The public landing page and what search engines and link previews fetch for it
  // (app/page.tsx, robots.ts, sitemap.ts, opengraph-image.tsx). No trading data.
  "/",
  "/robots.txt",
  "/sitemap.xml",
  "/opengraph-image",
  // Every page fetches these two in the background (AutoReloadOnDeploy and sw.js). Gated,
  // their 401 carries a Basic challenge, so the browser pops up its own sign-in box in
  // front of ordinary visitors. Neither holds trading data.
  "/api/version",
  "/offline.html",
]);

/**
 * Gates the OPERATOR's own private trading surface (/dashboard, /chat, /journal, and
 * every existing /api/* trading-control route) behind a single shared password -- this
 * app has no per-user login system for that surface, by design. Before this gate
 * existed, every trading-control route (kill switch, engine mode incl. enabling LIVE,
 * signal execution) had zero authentication, and the LIVE confirmation phrase is
 * hardcoded in this (public) repo, so it was never real protection against anyone who
 * could just reach the deployed URL.
 *
 * Two credential forms are accepted, checked in order below: a session cookie set by
 * /login (a real page/form so a browser password manager can offer to save it -- the
 * original problem this was added to solve, since the Basic Auth prompt below is a
 * native dialog outside the page's DOM that most browsers won't offer to save), or the
 * original `Authorization: Basic` header, kept unchanged specifically because the mobile
 * app authenticates every API call with it directly (see forex-ai-mobile's
 * src/lib/api/client.ts) and has no browser cookie jar to rely on. Basic Auth's own
 * "browser caches the credential per-origin and auto-attaches it to every request --
 * including EventSource, which can't set custom headers at all" property is one the
 * session cookie shares for free (cookies auto-attach same-origin too), so a browser tab
 * that's logged in via /login gets the same seamless EventSource/fetch behavior.
 *

 * `/account` and `/api/account/*` are a SEPARATE, genuinely public surface -- the Stage 1
 * customer-accounts system (see lib/account/), with its own real per-user login (email/
 * password + Google, DB-backed sessions). It's exempted from the operator's own Basic
 * Auth gate below on purpose: a future customer signing up has nothing to do with, and
 * must never need, the operator's own dashboard password.
 *
 * Named `proxy` (not `middleware`) -- Next.js 16 deprecated and renamed the file
 * convention; the file must be proxy.ts at the project root.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  // A signed-in operator has no use for the landing page.
  const operatorPassword = process.env.DASHBOARD_ACCESS_PASSWORD;
  if (
    pathname === "/" &&
    operatorPassword &&
    (isValidSessionCookie(request.cookies.get(SESSION_COOKIE_NAME)?.value, operatorPassword) ||
      isAuthorized(request.headers.get("authorization"), operatorPassword))
  ) {
    return NextResponse.redirect(new URL("/dashboard", request.url));
  }

  if (
    pathname.startsWith("/_next/") ||
    pathname.startsWith("/api/webhooks/tradingview") ||
    // Paystack's server calls this with no dashboard password; the route checks Paystack's own signature.
    pathname === "/api/webhooks/paystack" ||
    pathname === "/api/login" ||
    pathname.startsWith("/legal/") ||
    // The Forex AI logo and icon files (public/brand/), shown on the public landing and login pages. No trading data.
    pathname.startsWith("/brand/") ||
    pathname === "/account" ||
    pathname.startsWith("/account/") ||
    pathname === "/api/account" ||
    pathname.startsWith("/api/account/") ||
    PUBLIC_PATHS.has(pathname)
  ) {
    return NextResponse.next();
  }

  // Fails open only when the operator hasn't configured a password yet -- matches this
  // app's existing "off by default until explicitly configured" pattern (e.g. the
  // TradingView webhook itself returns 500, not silently-open, until its secret is set).
  const password = process.env.DASHBOARD_ACCESS_PASSWORD;
  if (!password) return NextResponse.next();

  // Either credential is accepted -- the session cookie (set by /login, see
  // dashboardSession.ts) for a real browser tab, OR the original Basic Auth header,
  // completely unchanged, for everything that still relies on it (the mobile app sends
  // its own `Authorization: Basic` header on every request, never a cookie -- see
  // forex-ai-mobile's src/lib/api/client.ts).
  if (isValidSessionCookie(request.cookies.get(SESSION_COOKIE_NAME)?.value, password)) {
    return NextResponse.next();
  }
  if (isAuthorized(request.headers.get("authorization"), password)) {
    return NextResponse.next();
  }

  // A real browser page load (not an API/fetch/EventSource call) with neither credential
  // goes to the new login page instead of the old Basic Auth popup -- `next` round-trips
  // back to whatever page they were actually trying to reach. Not counted as a failed
  // attempt below: simply never having logged in yet isn't a wrong-password guess.
  const accept = request.headers.get("accept") ?? "";
  if (request.method === "GET" && accept.includes("text/html")) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("next", pathname);
    return NextResponse.redirect(loginUrl);
  }

  // Alerts rather than blocks -- see authAttempts.ts's doc comment for why a hard
  // lockout on a single shared-password gate is the wrong tradeoff for a solo operator.
  // Only a request that sent a password counts: one with none at all (a health check, a
  // bot, a logged-out tab still polling) is refused but isn't a wrong-password guess.
  if (request.headers.get("authorization")) {
    reportFailedDashboardAuth(request.headers, pathname);
  }

  return unauthorizedResponse();
}

export const config = {
  matcher: "/:path*",
};
