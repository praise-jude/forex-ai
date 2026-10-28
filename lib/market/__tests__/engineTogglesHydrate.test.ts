import { afterEach, describe, expect, it, vi } from "vitest";

const getOptionalDb = vi.fn();
vi.mock("../../db/optionalClient", () => ({
  getOptionalDb: (...args: unknown[]) => getOptionalDb(...args),
}));

const sendNotification = vi.fn(() => Promise.resolve());
vi.mock("../pushNotifier", () => ({
  sendNotification: (...args: unknown[]) => sendNotification(...(args as [])),
}));

import { getEngineToggleOverride, hydrateEngineToggles, resetEngineTogglesForTests, setEngineToggle } from "../engineToggles";

type Row = { id: string; enabled: boolean };

/** A fake db whose select().from() fails `failures` times, then returns `rows`. */
function fakeDb(rows: Row[], failures: number) {
  let calls = 0;
  return {
    calls: () => calls,
    select: () => ({
      from: () => {
        calls++;
        return calls <= failures ? Promise.reject(new Error("ETIMEDOUT")) : Promise.resolve(rows);
      },
    }),
    insert: () => ({ values: () => ({ onConflictDoUpdate: () => ({ catch: () => Promise.resolve() }) }) }),
  };
}

const noSleep = () => Promise.resolve();

describe("hydrateEngineToggles", () => {
  afterEach(() => {
    resetEngineTogglesForTests();
    vi.clearAllMocks();
  });

  it("retries a failing DB read and restores the saved switches once it succeeds", async () => {
    const db = fakeDb(
      [
        { id: "live:range_engine", enabled: false },
        { id: "live:trend_continuation", enabled: true },
      ],
      3
    );
    getOptionalDb.mockReturnValue(db);
    const onGiveUp = vi.fn();

    await hydrateEngineToggles(noSleep, onGiveUp);

    expect(db.calls()).toBe(4);
    expect(getEngineToggleOverride("live", "range_engine")).toBe(false);
    expect(getEngineToggleOverride("live", "trend_continuation")).toBe(true);
    expect(onGiveUp).not.toHaveBeenCalled();
  });

  it("never overwrites a switch the operator flipped while hydrate was still retrying", async () => {
    const db = fakeDb([{ id: "live:trend_continuation", enabled: false }], 1);
    getOptionalDb.mockReturnValue(db);
    setEngineToggle("live", "trend_continuation", true);

    await hydrateEngineToggles(noSleep, vi.fn());

    expect(getEngineToggleOverride("live", "trend_continuation")).toBe(true);
  });

  it("gives up loudly (onGiveUp) instead of silently running on env defaults", async () => {
    getOptionalDb.mockReturnValue(fakeDb([], Number.POSITIVE_INFINITY));
    const onGiveUp = vi.fn();

    await hydrateEngineToggles(noSleep, onGiveUp);

    expect(onGiveUp).toHaveBeenCalledTimes(1);
    expect(getEngineToggleOverride("live", "range_engine")).toBeNull();
  });

  it("the default give-up path sends a risk alert", async () => {
    getOptionalDb.mockReturnValue(fakeDb([], Number.POSITIVE_INFINITY));

    await hydrateEngineToggles(noSleep);

    expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({ category: "risk_alert" }));
  });
});
