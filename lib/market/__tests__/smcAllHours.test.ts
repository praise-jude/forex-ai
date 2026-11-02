import { afterEach, describe, expect, it, vi } from "vitest";
import { smcAllHours } from "../sessions";

describe("smcAllHours", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is off unless SMC_ALL_HOURS is explicitly true", () => {
    vi.stubEnv("SMC_ALL_HOURS", "");
    expect(smcAllHours()).toBe(false);
    vi.stubEnv("SMC_ALL_HOURS", "false");
    expect(smcAllHours()).toBe(false);
    vi.stubEnv("SMC_ALL_HOURS", "true");
    expect(smcAllHours()).toBe(true);
  });
});
