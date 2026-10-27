import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pgTable, text } from "drizzle-orm/pg-core";

const fakeDb = vi.hoisted(() => ({
  enabled: true,
  failNext: 0,
  landed: [] as Record<string, unknown>[][],
}));

vi.mock("../optionalClient", () => ({
  getOptionalDb: () =>
    fakeDb.enabled
      ? {
          insert: () => ({
            values: (rows: Record<string, unknown>[]) => ({
              onConflictDoNothing: () => {
                if (fakeDb.failNext > 0) {
                  fakeDb.failNext--;
                  return Promise.reject(new Error("ETIMEDOUT"));
                }
                fakeDb.landed.push(rows);
                return Promise.resolve();
              },
            }),
          }),
        }
      : null,
}));

const { retryingInsert, pendingRowCountForTests } = await import("../retryingInsert");

// A fresh table object per test -- the retry queue is keyed by table.
const makeTable = (name: string) => pgTable(name, { id: text("id").primaryKey() });
let table = makeTable("t0");
let tableCount = 0;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
  fakeDb.enabled = true;
  fakeDb.failNext = 0;
  fakeDb.landed = [];
  table = makeTable(`t${++tableCount}`);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("retryingInsert", () => {
  it("writes straight through when the DB is up", async () => {
    retryingInsert("test", table, [{ id: "a" }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(fakeDb.landed).toEqual([[{ id: "a" }]]);
    expect(pendingRowCountForTests(table)).toBe(0);
  });

  it("queues a failed write and lands it on the next retry instead of losing it", async () => {
    fakeDb.failNext = 1;
    retryingInsert("test", table, [{ id: "a" }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(fakeDb.landed).toEqual([]);
    expect(pendingRowCountForTests(table)).toBe(1);

    retryingInsert("test", table, [{ id: "b" }]); // DB back -- lands directly
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fakeDb.landed).toEqual([[{ id: "b" }], [{ id: "a" }]]);
    expect(pendingRowCountForTests(table)).toBe(0);
  });

  it("keeps retrying through a longer outage", async () => {
    fakeDb.failNext = 3;
    retryingInsert("test", table, [{ id: "a" }]);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fakeDb.landed).toEqual([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fakeDb.landed).toEqual([[{ id: "a" }]]);
  });

  it("caps the queue, dropping the oldest rows first", async () => {
    fakeDb.failNext = 1;
    retryingInsert("test", table, Array.from({ length: 600 }, (_, i) => ({ id: String(i) })));
    await vi.advanceTimersByTimeAsync(0);
    expect(pendingRowCountForTests(table)).toBe(500);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fakeDb.landed[0][0]).toEqual({ id: "100" });
  });

  it("does nothing without a database", async () => {
    fakeDb.enabled = false;
    retryingInsert("test", table, [{ id: "a" }]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fakeDb.landed).toEqual([]);
    expect(pendingRowCountForTests(table)).toBe(0);
  });
});
