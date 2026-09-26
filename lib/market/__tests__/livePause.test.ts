import { afterEach, describe, expect, it } from "vitest";
import { dataAccountKey, isLiveAccountPaused } from "../livePause";
import { enableLiveMode, getEngineMode, LIVE_CONFIRMATION_PHRASE, resetEngineModeForTests } from "../engineMode";

afterEach(() => {
  delete process.env.LIVE_ACCOUNT_PAUSED;
  resetEngineModeForTests();
});

describe("isLiveAccountPaused", () => {
  it("is false when the variable is unset", () => {
    expect(isLiveAccountPaused()).toBe(false);
  });

  it("is true only for the exact string \"true\"", () => {
    process.env.LIVE_ACCOUNT_PAUSED = "true";
    expect(isLiveAccountPaused()).toBe(true);
    process.env.LIVE_ACCOUNT_PAUSED = "false";
    expect(isLiveAccountPaused()).toBe(false);
    process.env.LIVE_ACCOUNT_PAUSED = "1";
    expect(isLiveAccountPaused()).toBe(false);
  });
});

describe("enableLiveMode while the live account is paused", () => {
  it("refuses even with the correct confirmation phrase, and leaves the mode unchanged", () => {
    process.env.LIVE_ACCOUNT_PAUSED = "true";
    const result = enableLiveMode(LIVE_CONFIRMATION_PHRASE);
    expect(result.ok).toBe(false);
    expect(getEngineMode()).toBe("analysis");
  });

  it("still works normally when not paused", () => {
    expect(enableLiveMode(LIVE_CONFIRMATION_PHRASE)).toEqual({ ok: true });
    expect(getEngineMode()).toBe("live");
  });
});

describe('dataAccountKey', () => {
  it('is the live account normally', () => {
    expect(dataAccountKey()).toBe('live');
  });

  it('is the demo account while the live account is paused -- the demo then supplies candles and signals', () => {
    process.env.LIVE_ACCOUNT_PAUSED = 'true';
    expect(dataAccountKey()).toBe('demo');
  });

  it('goes back to live once the pause is removed', () => {
    process.env.LIVE_ACCOUNT_PAUSED = 'true';
    delete process.env.LIVE_ACCOUNT_PAUSED;
    expect(dataAccountKey()).toBe('live');
  });
});
