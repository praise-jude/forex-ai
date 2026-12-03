import { describe, expect, it } from "vitest";
import { clientIp, createRateLimiter } from "../rateLimit";

describe("createRateLimiter", () => {
  it("allows up to the limit, then blocks and says how long to wait", () => {
    const limiter = createRateLimiter({ windowMs: 60_000, max: 3 });
    expect(limiter.hit("a", 0).allowed).toBe(true);
    expect(limiter.hit("a", 1000).allowed).toBe(true);
    expect(limiter.hit("a", 2000).allowed).toBe(true);
    const blocked = limiter.hit("a", 3000);
    expect(blocked.allowed).toBe(false);
    if (!blocked.allowed) expect(blocked.retryAfterSeconds).toBe(57);
  });

  it("lets the same key through again once the window has passed", () => {
    const limiter = createRateLimiter({ windowMs: 60_000, max: 1 });
    expect(limiter.hit("a", 0).allowed).toBe(true);
    expect(limiter.hit("a", 30_000).allowed).toBe(false);
    expect(limiter.hit("a", 61_000).allowed).toBe(true);
  });

  it("counts each key separately", () => {
    const limiter = createRateLimiter({ windowMs: 60_000, max: 1 });
    expect(limiter.hit("a", 0).allowed).toBe(true);
    expect(limiter.hit("b", 0).allowed).toBe(true);
    expect(limiter.hit("a", 1).allowed).toBe(false);
  });

  it("does not count blocked attempts as extra hits that extend the wait", () => {
    const limiter = createRateLimiter({ windowMs: 60_000, max: 1 });
    limiter.hit("a", 0);
    for (let t = 1; t < 50; t++) limiter.hit("a", t * 1000);
    expect(limiter.hit("a", 61_000).allowed).toBe(true);
  });
});

describe("clientIp", () => {
  it("prefers Cloudflare's header, then the first forwarded address", () => {
    expect(clientIp(new Headers({ "cf-connecting-ip": "1.2.3.4", "x-forwarded-for": "9.9.9.9" }))).toBe("1.2.3.4");
    expect(clientIp(new Headers({ "x-forwarded-for": "5.6.7.8, 10.0.0.1" }))).toBe("5.6.7.8");
    expect(clientIp(new Headers())).toBe("unknown");
  });
});
