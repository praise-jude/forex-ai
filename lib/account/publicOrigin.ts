/**
 * The address customers actually use, for links in emails and for redirects.
 *
 * Behind the Cloudflare tunnel the app only ever sees its own internal address (http://localhost:3400),
 * so `new URL(request.url).origin` sends people to a page that cannot be reached from their phone. When
 * APP_BASE_URL is set it wins; otherwise the request's own origin is used (right for local development).
 * Kept free of database imports so it can be tested on its own.
 */
export function publicOrigin(requestUrl: string, env: Record<string, string | undefined> = process.env): string {
  const configured = env.APP_BASE_URL?.trim().replace(/\/+$/, "");
  return configured ? configured : new URL(requestUrl).origin;
}
