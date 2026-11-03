import { afterEach, describe, expect, it, vi } from "vitest";
import { smcTrendAgreementMode, TREND_AGREEMENT_MODE_DEFAULT } from "../signalEngine";

describe("smcTrendAgreementMode", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("follows SMC_TREND_AGREEMENT, and falls back to the default for anything else", () => {
    vi.stubEnv("SMC_TREND_AGREEMENT", "off");
    expect(smcTrendAgreementMode()).toBe("off");
    vi.stubEnv("SMC_TREND_AGREEMENT", "h1_only");
    expect(smcTrendAgreementMode()).toBe("h1_only");
    vi.stubEnv("SMC_TREND_AGREEMENT", "nonsense");
    expect(smcTrendAgreementMode()).toBe(TREND_AGREEMENT_MODE_DEFAULT);
    vi.stubEnv("SMC_TREND_AGREEMENT", "");
    expect(smcTrendAgreementMode()).toBe(TREND_AGREEMENT_MODE_DEFAULT);
  });
});
