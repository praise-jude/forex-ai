import { describe, expect, it } from "vitest";
import {
  ConnectSchema,
  MAX_RISK_PCT,
  MAX_SIGNAL_AGE_MS,
  MAX_TRADES_PER_DAY,
  appendLog,
  canCopy,
  effectiveRiskPct,
  isDemoServer,
  rememberSignal,
  rollDay,
  shouldCopyToMembers,
  type PilotMember,
} from "../pilotModel";

const NOW = Date.UTC(2026, 11, 3, 9, 0, 0);
const member = (over: Partial<PilotMember> = {}): PilotMember => ({
  accountId: "cdafc3db-3d48-4fcc-960d-fe660aef3495",
  tokenEnc: "v1.x.y.z",
  tokenLast4: "abcd",
  region: "london",
  riskPct: 0.5,
  status: "approved",
  server: "EBCFinancialGroupKY-Demo",
  connectedAt: 1,
  approvedAt: 2,
  day: { key: "2026-12-03", startEquity: 10000, trades: 0, halted: false },
  copiedSignalIds: [],
  log: [],
  ...over,
});

describe("isDemoServer (the rule that keeps real money out)", () => {
  it("accepts a server whose name says demo, in any case", () => {
    expect(isDemoServer("EBCFinancialGroupKY-Demo")).toBe(true);
    expect(isDemoServer("Broker-DEMO-2")).toBe(true);
  });
  it("refuses live servers, empty and missing names", () => {
    expect(isDemoServer("EBCFinancialGroupKY-Live01")).toBe(false);
    expect(isDemoServer("")).toBe(false);
    expect(isDemoServer(undefined)).toBe(false);
    expect(isDemoServer(null)).toBe(false);
  });
});

describe("ConnectSchema", () => {
  const token = "eyJhbGciOiJIUzI1NiJ9." + "a".repeat(40) + ".sig";
  it("accepts a good account id and token and fills defaults", () => {
    const r = ConnectSchema.parse({ accountId: "cdafc3db-3d48-4fcc-960d-fe660aef3495", token });
    expect(r.region).toBe("london");
    expect(r.riskPct).toBe(0.5);
  });
  it("rejects a bad id, a short token, a risk above the cap and an unknown region", () => {
    expect(ConnectSchema.safeParse({ accountId: "123", token }).success).toBe(false);
    expect(ConnectSchema.safeParse({ accountId: "cdafc3db-3d48-4fcc-960d-fe660aef3495", token: "short" }).success).toBe(false);
    expect(ConnectSchema.safeParse({ accountId: "cdafc3db-3d48-4fcc-960d-fe660aef3495", token, riskPct: 5 }).success).toBe(false);
    expect(ConnectSchema.safeParse({ accountId: "cdafc3db-3d48-4fcc-960d-fe660aef3495", token, region: "mars" }).success).toBe(false);
  });
});

describe("rollDay", () => {
  it("keeps today's counters and starts fresh on a new UTC day", () => {
    const today = { key: "2026-12-03", startEquity: 100, trades: 2, halted: true };
    expect(rollDay(today, NOW, 90)).toBe(today);
    const next = rollDay(today, NOW + 24 * 3600_000, 95);
    expect(next).toEqual({ key: "2026-12-04", startEquity: 95, trades: 0, halted: false });
  });
});

describe("canCopy", () => {
  const m = member();
  it("allows a normal copy", () => {
    expect(canCopy(m, m.day, 10000, "s1", 30_000)).toEqual({ ok: true });
  });
  it("blocks anyone who is not approved", () => {
    for (const status of ["pending", "paused", "rejected"] as const) expect(canCopy(member({ status }), m.day, 10000, "s1", 0).ok).toBe(false);
  });
  it("never copies the same signal twice", () => {
    expect(canCopy(member({ copiedSignalIds: ["s1"] }), m.day, 10000, "s1", 0).ok).toBe(false);
  });
  it("skips a signal that is too old", () => {
    expect(canCopy(m, m.day, 10000, "s1", MAX_SIGNAL_AGE_MS + 1).ok).toBe(false);
    expect(canCopy(m, m.day, 10000, "s1", null).ok).toBe(true);
  });
  it("stops after the daily loss limit and after the trade cap", () => {
    expect(canCopy(m, m.day, 9799, "s1", 0).ok).toBe(false); // down 2.01%
    expect(canCopy(m, m.day, 9801, "s1", 0).ok).toBe(true);
    expect(canCopy(m, { ...m.day, halted: true }, 10000, "s1", 0).ok).toBe(false);
    expect(canCopy(m, { ...m.day, trades: MAX_TRADES_PER_DAY }, 10000, "s1", 0).ok).toBe(false);
  });
});

describe("risk and bookkeeping", () => {
  it("caps risk at the hard limit and floors it", () => {
    expect(effectiveRiskPct({ riskPct: 5 })).toBe(MAX_RISK_PCT);
    expect(effectiveRiskPct({ riskPct: 0.5 })).toBe(0.5);
    expect(effectiveRiskPct({ riskPct: 0 })).toBe(0.1);
  });
  it("keeps only the latest log entries and signal ids", () => {
    let log: ReturnType<typeof appendLog> = [];
    for (let i = 0; i < 60; i++) log = appendLog(log, { at: i, signalId: `s${i}`, pair: "EUR/USD", outcome: "placed", detail: "" });
    expect(log).toHaveLength(40);
    expect(log[0].signalId).toBe("s20");
    let ids: string[] = [];
    for (let i = 0; i < 50; i++) ids = rememberSignal(ids, `s${i}`);
    expect(ids).toHaveLength(30);
  });
});

describe("shouldCopyToMembers", () => {
  const base = { enabled: true, mode: "demo", source: "london_breakout", autopilotSources: [] as string[] };
  it("copies London and Tokyo breakouts when switched on and not in analysis", () => {
    expect(shouldCopyToMembers(base)).toBe(true);
    expect(shouldCopyToMembers({ ...base, source: "tokyo_breakout", mode: "live" })).toBe(true);
  });
  it("does nothing when the switch is off, in analysis mode, or for other engines", () => {
    expect(shouldCopyToMembers({ ...base, enabled: false })).toBe(false);
    expect(shouldCopyToMembers({ ...base, mode: "analysis" })).toBe(false);
    expect(shouldCopyToMembers({ ...base, source: "smc" })).toBe(false);
  });
  it("respects the autopilot's own source list", () => {
    expect(shouldCopyToMembers({ ...base, autopilotSources: ["breakout_4h"] })).toBe(false);
    expect(shouldCopyToMembers({ ...base, autopilotSources: ["london_breakout"] })).toBe(true);
  });
});

describe("live track rules", () => {
  it("isLiveServer needs a named, non-demo server", async () => {
    const { isLiveServer, TRACK_RULES, shouldCopyToLiveMembers } = await import("../pilotModel");
    expect(isLiveServer("EBCFinancialGroupKY-Live")).toBe(true);
    expect(isLiveServer("EBCFinancialGroupKY-Demo")).toBe(false);
    expect(isLiveServer("")).toBe(false);
    expect(isLiveServer(undefined)).toBe(false);
    expect(TRACK_RULES.live.maxRiskPct).toBeLessThan(TRACK_RULES.demo.maxRiskPct);
    expect(TRACK_RULES.live.maxTradesPerDay).toBeLessThan(TRACK_RULES.demo.maxTradesPerDay);
    expect(TRACK_RULES.live.dailyLossHaltPct).toBeLessThan(TRACK_RULES.demo.dailyLossHaltPct);
    const base = { enabled: true, source: "london_breakout", autopilotSources: [] as string[] };
    expect(shouldCopyToLiveMembers({ ...base, mode: "live" })).toBe(true);
    expect(shouldCopyToLiveMembers({ ...base, mode: "demo" })).toBe(false);
    expect(shouldCopyToLiveMembers({ ...base, mode: "analysis" })).toBe(false);
  });
  it("the live connect schema caps risk at 0.5", async () => {
    const { connectSchemaFor } = await import("../pilotModel");
    const good = { accountId: "cdafc3db-3d48-4fcc-960d-fe660aef3495", token: "a".repeat(60) };
    expect(connectSchemaFor("live").safeParse({ ...good, riskPct: 0.5 }).success).toBe(true);
    expect(connectSchemaFor("live").safeParse({ ...good, riskPct: 0.6 }).success).toBe(false);
    expect(connectSchemaFor("live").parse(good).riskPct).toBe(0.25);
  });
});
