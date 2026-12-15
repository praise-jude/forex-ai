import { describe, expect, it } from "vitest";
import { engineLabelFor } from "../engineLabel";

const e = (signalId: string, source?: string) => ({ signalId, context: source ? { source } : null }) as never;

describe("engineLabelFor", () => {
  it("reads breakout engines from the signal id", () => {
    expect(engineLabelFor(e("breakout-london_breakout-GBPUSD-short-2026-12-14"))).toBe("London breakout");
    expect(engineLabelFor(e("breakout-tokyo_breakout-GBPUSD-short-2026-12-14"))).toBe("Tokyo breakout");
    expect(engineLabelFor(e("breakout-breakout_4h-EURUSD-long-1797300000000"))).toBe("4H breakout");
  });
  it("reads the other engines from the context, and calls the rest Manual", () => {
    expect(engineLabelFor(e("uuid-1", "smc"))).toBe("SMC");
    expect(engineLabelFor(e("uuid-2", "mean_reversion"))).toBe("Range");
    expect(engineLabelFor(e("uuid-3", "trend_continuation"))).toBe("Trend");
    expect(engineLabelFor(e("uuid-4"))).toBe("Manual");
  });
});
