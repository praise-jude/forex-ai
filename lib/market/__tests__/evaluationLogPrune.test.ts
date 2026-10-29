import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getOptionalDb = vi.fn();

vi.mock("../../db/optionalClient", () => ({
  getOptionalDb: (...args: unknown[]) => getOptionalDb(...args),
}));

vi.mock("../pushNotifier", () => ({
  sendNotification: vi.fn().mockResolvedValue(undefined),
}));

function clearGlobalState() {
  const g = globalThis as Record<symbol, unknown>;
  delete g[Symbol.for("forex-ai.evaluationLog.healthState")];
  delete g[Symbol.for("forex-ai.evaluationLog.pruneState")];
}

/** Minimal stand-in for drizzle's chained delete()/select() builders. Each delete call
 * "removes" up to `batchSize` of the remaining old rows and reports them via returning(). */
function fakeDb(oldRows: number, batchSize = 5000) {
  let remaining = oldRows;
  const deleteCalls: number[] = [];
  const selectChain = { from: () => selectChain, where: () => selectChain, limit: () => selectChain };
  const db = {
    select: () => selectChain,
    delete: () => ({
      where: () => ({
        returning: async () => {
          const n = Math.min(remaining, batchSize);
          remaining -= n;
          deleteCalls.push(n);
          return Array.from({ length: n }, (_, i) => ({ id: String(i) }));
        },
      }),
    }),
  };
  return { db, deleteCalls, remaining: () => remaining };
}

beforeEach(() => {
  getOptionalDb.mockReset().mockReturnValue(null);
  clearGlobalState();
  vi.resetModules();
});

afterEach(() => {
  vi.useRealTimers();
  clearGlobalState();
});

describe("evaluation log pruning", () => {
  it("is a no-op with no database configured", async () => {
    const { pruneOnce } = await import("../evaluationLog");
    expect(await pruneOnce()).toBe(0);
  });

  it("deletes old rows in bounded batches until none remain", async () => {
    const fake = fakeDb(12_345);
    getOptionalDb.mockReturnValue(fake.db);
    const { pruneOnce } = await import("../evaluationLog");
    const deleted = await pruneOnce();
    expect(deleted).toBe(12_345);
    expect(fake.remaining()).toBe(0);
    expect(fake.deleteCalls).toEqual([5000, 5000, 2345]);
  });

  it("does not run two prunes on top of each other", async () => {
    const fake = fakeDb(10_001);
    getOptionalDb.mockReturnValue(fake.db);
    const { pruneOnce } = await import("../evaluationLog");
    const [a, b] = await Promise.all([pruneOnce(), pruneOnce()]);
    expect(a + b).toBe(10_001);
    expect([a, b]).toContain(0);
  });

  it("runs a first prune shortly after boot instead of waiting the full 6h interval", async () => {
    vi.useFakeTimers();
    const fake = fakeDb(10);
    getOptionalDb.mockReturnValue(fake.db);
    const { startEvaluationLogPruning } = await import("../evaluationLog");
    startEvaluationLogPruning();
    expect(fake.deleteCalls).toEqual([]);
    await vi.advanceTimersByTimeAsync(3 * 60 * 1000);
    expect(fake.deleteCalls).toEqual([10]);
  });
});
