/**
 * A small in-memory sliding-window limiter, for sign-up, sign-in and password-reset requests.
 *
 * It lives in this process only: a restart clears it, and it is not shared between servers. That is enough for
 * one server and it stops the cheap abuse (a script creating accounts, or making the site send hundreds of
 * emails). It is not a substitute for Cloudflare's own rate limiting rules if the site is ever attacked hard.
 */

export interface RateLimiter {
  /** Records a hit and returns whether it is allowed, plus how many seconds to wait when it is not. */
  hit(key: string, now?: number): { allowed: true } | { allowed: false; retryAfterSeconds: number };
  /** Test and housekeeping helper. */
  reset(): void;
}

export function createRateLimiter(options: { windowMs: number; max: number }): RateLimiter {
  const hits = new Map<string, number[]>();
  let lastSweep = 0;

  return {
    hit(key, now = Date.now()) {
      // Drop idle keys now and then so the map cannot grow forever.
      if (now - lastSweep > options.windowMs) {
        lastSweep = now;
        for (const [k, times] of hits) if (times.every((t) => now - t >= options.windowMs)) hits.delete(k);
      }
      const recent = (hits.get(key) ?? []).filter((t) => now - t < options.windowMs);
      if (recent.length >= options.max) {
        hits.set(key, recent);
        return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((recent[0] + options.windowMs - now) / 1000)) };
      }
      recent.push(now);
      hits.set(key, recent);
      return { allowed: true };
    },
    reset() {
      hits.clear();
    },
  };
}

/** The caller's address behind Cloudflare and the tunnel: Cloudflare's own header first, then the proxy chain. */
export function clientIp(headers: Headers): string {
  const cf = headers.get("cf-connecting-ip")?.trim();
  if (cf) return cf;
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || "unknown";
}

// One limiter per kind of request, shared across route handlers in this process.
const globalKey = Symbol.for("forex-ai.accountRateLimiters");
type Limiters = { signup: RateLimiter; signin: RateLimiter; reset: RateLimiter };
const g = globalThis as typeof globalThis & { [globalKey]?: Limiters };

export const limiters: Limiters = (g[globalKey] ??= {
  // 5 new accounts per hour from one address.
  signup: createRateLimiter({ windowMs: 60 * 60_000, max: 5 }),
  // 10 sign-in tries per 15 minutes per address+email.
  signin: createRateLimiter({ windowMs: 15 * 60_000, max: 10 }),
  // 5 reset emails per hour per address, so the site cannot be used to spam an inbox.
  reset: createRateLimiter({ windowMs: 60 * 60_000, max: 5 }),
});

export function tooManyRequests(retryAfterSeconds: number): Response {
  return Response.json(
    { error: "rate_limited", message: `Too many attempts. Please wait ${Math.ceil(retryAfterSeconds / 60)} minute(s) and try again.` },
    { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } }
  );
}
