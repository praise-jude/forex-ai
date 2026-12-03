import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { copySignalToMembers, type CopierDeps } from "../pilotCopier";
import { encryptSecret } from "../credentials";
import type { MemberCreds, MemberOrder } from "../metaApiRest";
import type { PilotMember } from "../pilotModel";
import type { Signal } from "../../market/types";

const key = randomBytes(32);
const NOW = Date.UTC(2026, 11, 3, 9, 0, 0);

const signal = {
  id: "sig-1",
  source: "london_breakout",
  pair: "EUR/USD",
  direction: "long",
  entry: 1.1,
  stopLoss: 1.098, // 20 pips
  takeProfit: 1.104,
  barClosedAt: NOW - 20_000,
} as unknown as Signal;

function member(over: Partial<PilotMember> = {}): PilotMember {
  return {
    accountId: "cdafc3db-3d48-4fcc-960d-fe660aef3495",
    tokenEnc: encryptSecret("member-token-value", key),
    tokenLast4: "alue",
    region: "london",
    riskPct: 0.5,
    status: "approved",
    server: "Broker-Demo",
    connectedAt: 1,
    approvedAt: 2,
    day: { key: "2026-12-03", startEquity: 10000, trades: 0, halted: false },
    copiedSignalIds: [],
    log: [],
    ...over,
  };
}

function setup(members: Record<string, PilotMember>, opts: { enabled?: boolean; server?: string; equity?: number; placeFails?: boolean; key?: Buffer | null } = {}) {
  const store = new Map(Object.entries(members));
  const orders: { creds: MemberCreds; order: MemberOrder }[] = [];
  const deps: CopierDeps = {
    isEnabled: async () => opts.enabled ?? true,
    loadMembers: async () => new Map(store),
    saveMember: async (id, m) => {
      store.set(id, m);
    },
    key: () => (opts.key === undefined ? key : opts.key),
    accountInfo: async () => ({ server: opts.server ?? "Broker-Demo", balance: opts.equity ?? 10000, equity: opts.equity ?? 10000, currency: "USD", tradeAllowed: true }),
    symbolSpec: async () => ({ contractSize: 100000, volumeStep: 0.01, volumeMin: 0.01, volumeMax: 100, point: 0.00001 }),
    placeOrder: async (creds, order) => {
      if (opts.placeFails) throw new Error("The broker refused the order: TRADE_RETCODE_INVALID_STOPS");
      orders.push({ creds, order });
      return { orderId: "1" };
    },
    now: () => NOW,
  };
  return { store, orders, deps };
}

describe("copySignalToMembers", () => {
  it("places a sized order on an approved member's demo account and records it", async () => {
    const { store, orders, deps } = setup({ u1: member() });
    const r = await copySignalToMembers(signal, deps);
    expect(r).toEqual({ attempted: 1, placed: 1 });
    expect(orders).toHaveLength(1);
    // 0.5% of 10,000 = $50 over a 20-pip stop at $10/pip per lot = 0.25 lots
    expect(orders[0].order).toMatchObject({ direction: "long", volume: 0.25, stopLoss: 1.098, takeProfit: 1.104 });
    expect(orders[0].creds.token).toBe("member-token-value");
    const saved = store.get("u1")!;
    expect(saved.day.trades).toBe(1);
    expect(saved.copiedSignalIds).toContain("sig-1");
    expect(saved.log.at(-1)).toMatchObject({ outcome: "placed" });
  });

  it("does nothing when the master switch is off or the credential key is missing", async () => {
    const off = setup({ u1: member() }, { enabled: false });
    expect(await copySignalToMembers(signal, off.deps)).toEqual({ attempted: 0, placed: 0 });
    const noKey = setup({ u1: member() }, { key: null });
    expect(await copySignalToMembers(signal, noKey.deps)).toEqual({ attempted: 0, placed: 0 });
    expect(off.orders).toHaveLength(0);
    expect(noKey.orders).toHaveLength(0);
  });

  it("ignores members who are not approved", async () => {
    const { orders, deps } = setup({ a: member({ status: "pending" }), b: member({ status: "paused" }), c: member({ status: "rejected" }) });
    expect(await copySignalToMembers(signal, deps)).toEqual({ attempted: 0, placed: 0 });
    expect(orders).toHaveLength(0);
  });

  it("REFUSES a live server: nothing is sent and the member is paused by safety", async () => {
    const { store, orders, deps } = setup({ u1: member() }, { server: "EBCFinancialGroupKY-Live01" });
    expect((await copySignalToMembers(signal, deps)).placed).toBe(0);
    expect(orders).toHaveLength(0);
    expect(store.get("u1")).toMatchObject({ status: "paused", pausedBy: "safety" });
  });

  it("pauses a member whose stored token cannot be read", async () => {
    const { store, orders, deps } = setup({ u1: member({ tokenEnc: "v1.bad.bad.bad" }) });
    await copySignalToMembers(signal, deps);
    expect(orders).toHaveLength(0);
    expect(store.get("u1")).toMatchObject({ status: "paused", pausedBy: "safety" });
  });

  it("never copies the same signal twice", async () => {
    const { orders, deps } = setup({ u1: member({ copiedSignalIds: ["sig-1"] }) });
    await copySignalToMembers(signal, deps);
    expect(orders).toHaveLength(0);
  });

  it("stops for the day after the loss limit and marks the day halted", async () => {
    const { store, orders, deps } = setup({ u1: member() }, { equity: 9700 }); // down 3% from 10,000
    await copySignalToMembers(signal, deps);
    expect(orders).toHaveLength(0);
    expect(store.get("u1")!.day.halted).toBe(true);
  });

  it("skips a signal that is too old to enter", async () => {
    const { orders, deps } = setup({ u1: member() });
    await copySignalToMembers({ ...signal, barClosedAt: NOW - 10 * 60_000 } as Signal, deps);
    expect(orders).toHaveLength(0);
  });

  it("keeps going for other members when one fails, and logs the failure on that member only", async () => {
    const { store, deps } = setup({ u1: member(), u2: member() }, { placeFails: true });
    const r = await copySignalToMembers(signal, deps);
    expect(r).toEqual({ attempted: 2, placed: 0 });
    expect(store.get("u1")!.log.at(-1)).toMatchObject({ outcome: "error" });
    expect(store.get("u2")!.log.at(-1)).toMatchObject({ outcome: "error" });
    // a refused order is remembered so the same signal is not retried
    expect(store.get("u1")!.copiedSignalIds).toContain("sig-1");
  });
});
