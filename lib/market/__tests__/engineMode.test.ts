import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getOptionalDb = vi.fn();
const sendNotification = vi.fn<() => Promise<void>>();

vi.mock("../../db/optionalClient", () => ({
  getOptionalDb: (...args: unknown[]) => getOptionalDb(...args),
}));

vi.mock("../pushNotifier", () => ({
  sendNotification: (...args: unknown[]) => sendNotification(...(args as [])),
}));

import {
  LIVE_CONFIRMATION_PHRASE,
  autoExecutionAccount,
  checkEngineModeAfterRestart,
  enableLiveMode,
  getEngineMode,
  manualExecutionAccount,
  resetEngineModeForTests,
  setEngineMode,
} from "../engineMode";

/** Fakes just enough of the drizzle chain checkEngineModeAfterRestart/persistMode use --
 * a select().from().where().limit() read returning `rows`, and an insert().values()
 * .onConflictDoUpdate() write that always resolves. */
function fakeDb(rows: { mode: string }[]) {
  return {
    select: () => ({ from: () => ({ where: () => ({ limit: () => Promise.resolve(rows) }) }) }),
    insert: () => ({ values: () => ({ onConflictDoUpdate: () => Promise.resolve(undefined) }) }),
  };
}

beforeEach(() => {
  getOptionalDb.mockReset().mockReturnValue(null);
  sendNotification.mockReset().mockResolvedValue(undefined);
});

describe("engineMode", () => {
  afterEach(() => {
    resetEngineModeForTests();
  });

  it("defaults to analysis", () => {
    expect(getEngineMode()).toBe("analysis");
  });

  it("setEngineMode switches between analysis and demo with no gating", () => {
    setEngineMode("demo");
    expect(getEngineMode()).toBe("demo");
    setEngineMode("analysis");
    expect(getEngineMode()).toBe("analysis");
  });

  it("enableLiveMode rejects a wrong phrase and leaves mode unchanged", () => {
    const result = enableLiveMode("not the phrase");
    expect(result).toEqual({ ok: false, error: expect.any(String) });
    expect(getEngineMode()).toBe("analysis");
  });

  it("enableLiveMode accepts the exact phrase, including surrounding whitespace", () => {
    expect(enableLiveMode(`  ${LIVE_CONFIRMATION_PHRASE}  `)).toEqual({ ok: true });
    expect(getEngineMode()).toBe("live");
  });

  it("resetEngineModeForTests always returns to analysis", () => {
    setEngineMode("demo");
    resetEngineModeForTests();
    expect(getEngineMode()).toBe("analysis");
  });
});

describe("checkEngineModeAfterRestart", () => {
  afterEach(() => {
    resetEngineModeForTests();
  });

  it("no-ops (mode stays at its module-load default, no notification) when DATABASE_URL isn't configured", async () => {
    // getOptionalDb() already defaults to null via the top-level beforeEach.
    await checkEngineModeAfterRestart();
    expect(getEngineMode()).toBe("analysis");
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("auto-resumes DEMO after a restart -- it risks no real money, unlike LIVE", async () => {
    getOptionalDb.mockReturnValue(fakeDb([{ mode: "demo" }]));
    await checkEngineModeAfterRestart();
    expect(getEngineMode()).toBe("demo");
    expect(sendNotification).toHaveBeenCalledWith(
      expect.objectContaining({ category: "engine_mode_reset", title: expect.stringContaining("resumed") })
    );
  });

  it("never auto-resumes LIVE here -- leaves mode ANALYSIS, reports the previous mode, and defers notifying to liveModeRecovery", async () => {
    getOptionalDb.mockReturnValue(fakeDb([{ mode: "live" }]));
    const previousMode = await checkEngineModeAfterRestart();
    expect(getEngineMode()).toBe("analysis");
    // The "was LIVE" signal is handed back for liveModeRecovery.startLiveModeRecovery to
    // act on -- this function itself no longer notifies for the LIVE case (nor persists
    // "analysis" over it, so a second restart mid-recovery still knows to keep trying).
    expect(previousMode).toBe("live");
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("does nothing when no mode was ever persisted before (first-ever boot)", async () => {
    getOptionalDb.mockReturnValue(fakeDb([]));
    await checkEngineModeAfterRestart();
    expect(getEngineMode()).toBe("analysis");
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("resolves without throwing if the DB read keeps rejecting, and alerts that the autopilot is OFF", async () => {
    // A broken read alone can't take the whole restart check down -- but it must no
    // longer be silent (2026-10-29: LIVE sat off through the London open unnoticed).
    getOptionalDb.mockReturnValue({
      ...fakeDb([]),
      select: () => ({
        from: () => ({
          where: () => ({
            limit: () => Promise.reject(new Error("connection refused")),
          }),
        }),
      }),
    });
    const noSleep = vi.fn(() => Promise.resolve());
    await expect(checkEngineModeAfterRestart(noSleep)).resolves.toBeUndefined();
    expect(getEngineMode()).toBe("analysis");
    expect(noSleep).toHaveBeenCalled();
    expect(sendNotification).toHaveBeenCalledWith(
      expect.objectContaining({ category: "engine_mode_reset", title: expect.stringContaining("Autopilot is OFF") })
    );
  });

  it("retries a failing DB read and still hands back a pre-restart LIVE once the DB answers", async () => {
    let calls = 0;
    getOptionalDb.mockReturnValue({
      ...fakeDb([]),
      select: () => ({
        from: () => ({
          where: () => ({
            limit: () => (++calls <= 2 ? Promise.reject(new Error("ETIMEDOUT")) : Promise.resolve([{ mode: "live" }])),
          }),
        }),
      }),
    });
    const previousMode = await checkEngineModeAfterRestart(() => Promise.resolve());
    expect(calls).toBe(3);
    expect(previousMode).toBe("live");
    expect(sendNotification).not.toHaveBeenCalled();
  });
});

describe("manualExecutionAccount", () => {
  it("targets live in analysis and live modes, demo only in demo mode", () => {
    expect(manualExecutionAccount("analysis")).toBe("live");
    expect(manualExecutionAccount("live")).toBe("live");
    expect(manualExecutionAccount("demo")).toBe("demo");
  });
});

describe("autoExecutionAccount", () => {
  it("is null in analysis (no auto-execution), otherwise matches the mode", () => {
    expect(autoExecutionAccount("analysis")).toBeNull();
    expect(autoExecutionAccount("demo")).toBe("demo");
    expect(autoExecutionAccount("live")).toBe("live");
  });
});
