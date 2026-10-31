import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildTools, type ToolContext } from "../tools";
import { signalStore } from "../../market/signalStore";
import { predictionStore } from "../../market/predictionStore";
import { resetEngineModeForTests } from "../../market/engineMode";
import { buildSignal } from "../../market/__tests__/fixtures";
import { buildSignalAnnouncement } from "../../voice/grammar";

// Loosely typed on purpose: buildTools() returns a heterogeneous array of tools each
// with their own input schema, and these tests deliberately call `run()` directly
// (bypassing the SDK's own schema validation) to exercise the confirm-phrase gate in
// isolation -- the real per-tool input types are already enforced by tools.ts itself.
type TestableTool = { run: (input: Record<string, unknown>) => Promise<unknown> };

function findTool(tools: ReturnType<typeof buildTools>, name: string): TestableTool {
  const tool = tools.find((t) => t.name === name);
  if (!tool) throw new Error(`tool ${name} not found`);
  return tool as unknown as TestableTool;
}

function ctxWith(rawUserMessage: string): ToolContext {
  return { rawUserMessage, origin: "http://localhost:3000", authHeader: "Basic dGVzdDpwYXNz" };
}

describe("chat tools -- confirm-phrase safety gates", () => {
  beforeEach(() => {
    resetEngineModeForTests();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe("execute_trade", () => {
    it("refuses to place the trade when the raw message does not contain the exact confirm phrase", async () => {
      const signal = buildSignal({ id: "safety-test-1", pair: "EUR/USD", direction: "long" });
      signalStore.add(signal);
      const fetchSpy = vi.fn();
      vi.stubGlobal("fetch", fetchSpy);

      const tools = buildTools(ctxWith("yes place it"));
      const execute_trade = findTool(tools, "execute_trade");
      const raw = await execute_trade.run({ signalId: signal.id });
      const result = JSON.parse(raw as string);

      expect(result.ok).toBe(false);
      expect(result.error).toBe("confirmation_required");
      expect(result.message).toContain("CONFIRM BUY EURUSD");
      // Must never reach the broker/execute route without the exact phrase.
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("refuses a near-miss phrase (extra/missing words), not just a blank one", async () => {
      const signal = buildSignal({ id: "safety-test-2", pair: "GBP/USD", direction: "short" });
      signalStore.add(signal);
      const fetchSpy = vi.fn();
      vi.stubGlobal("fetch", fetchSpy);

      const tools = buildTools(ctxWith("CONFIRM SELL GBPUSD PLEASE"));
      const execute_trade = findTool(tools, "execute_trade");
      const raw = await execute_trade.run({ signalId: signal.id });
      const result = JSON.parse(raw as string);

      expect(result.ok).toBe(false);
      expect(result.error).toBe("confirmation_required");
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("proceeds to call the real execute route only once the exact confirm phrase is present", async () => {
      const signal = buildSignal({ id: "safety-test-3", pair: "EUR/USD", direction: "long" });
      signalStore.add(signal);
      const fetchSpy = vi.fn().mockResolvedValue({
        json: async () => ({ status: "duplicate" }),
      });
      vi.stubGlobal("fetch", fetchSpy);

      const tools = buildTools(ctxWith("confirm buy eurusd"));
      const execute_trade = findTool(tools, "execute_trade");
      await execute_trade.run({ signalId: signal.id });

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const [url, init] = fetchSpy.mock.calls[0];
      expect(url).toBe(`http://localhost:3000/api/signals/${signal.id}/execute`);
      expect((init as RequestInit).headers).toMatchObject({ authorization: "Basic dGVzdDpwYXNz" });
      // Forwards the exact phrase it already verified above -- the execute route's own
      // confirmationMode.ts gate requires this now, not just this tool's own check.
      expect(JSON.parse((init as RequestInit).body as string)).toEqual({ confirmationPhrase: "CONFIRM BUY EURUSD" });
    });

    it("never fabricates a fill -- an unknown signal id is refused before any network call", async () => {
      const fetchSpy = vi.fn();
      vi.stubGlobal("fetch", fetchSpy);

      const tools = buildTools(ctxWith("CONFIRM BUY EURUSD"));
      const execute_trade = findTool(tools, "execute_trade");
      const raw = await execute_trade.run({ signalId: "does-not-exist" });
      const result = JSON.parse(raw as string);

      expect(result.ok).toBe(false);
      expect(result.error).toBe("not_found");
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });

  describe("set_engine_mode", () => {
    it("refuses to enable live mode without the exact 'ENABLE LIVE TRADING' phrase", async () => {
      const fetchSpy = vi.fn();
      vi.stubGlobal("fetch", fetchSpy);

      const tools = buildTools(ctxWith("please turn on live trading"));
      const set_engine_mode = findTool(tools, "set_engine_mode");
      const raw = await set_engine_mode.run({ mode: "live" });
      const result = JSON.parse(raw as string);

      expect(result.ok).toBe(false);
      expect(result.error).toBe("confirmation_required");
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("proceeds to call the real engine-mode route once the exact phrase is present", async () => {
      const fetchSpy = vi.fn().mockResolvedValue({ json: async () => ({ mode: "live" }) });
      vi.stubGlobal("fetch", fetchSpy);

      const tools = buildTools(ctxWith("ENABLE LIVE TRADING"));
      const set_engine_mode = findTool(tools, "set_engine_mode");
      await set_engine_mode.run({ mode: "live" });

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const [url, init] = fetchSpy.mock.calls[0];
      expect(url).toBe("http://localhost:3000/api/engine-mode");
      expect(JSON.parse((init as RequestInit).body as string)).toMatchObject({ mode: "live" });
    });

    it("does not require any confirm phrase for the safe directions (analysis/demo)", async () => {
      const fetchSpy = vi.fn().mockResolvedValue({ json: async () => ({ mode: "analysis" }) });
      vi.stubGlobal("fetch", fetchSpy);

      const tools = buildTools(ctxWith("switch to analysis mode"));
      const set_engine_mode = findTool(tools, "set_engine_mode");
      await set_engine_mode.run({ mode: "analysis" });

      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe("get_predictions -- both engines distinguishable", () => {
    it("exposes source on every prediction so a same pair/timeframe SMC and Range Engine (mean_reversion) read never collide or get defaulted to SMC", async () => {
      vi.stubEnv("RANGE_ENGINE_ENABLED", "true");
      predictionStore.set("USD/CHF", "15m", {
        pair: "USD/CHF",
        timeframe: "15m",
        source: "smc",
        evaluation: { status: "no_trade", reason: { code: "trend_disagreement", impliedDirection: "long", d1: "bullish", h4: "bullish", h1: "bearish" } },
        time: Date.now(),
        regime: "strong_uptrend",
        trends: { d1: "bullish", h4: "bullish", h1: "bearish", d1Gap: null, h4Gap: null, h1Gap: null },
      });
      predictionStore.set("USD/CHF", "15m", {
        pair: "USD/CHF",
        timeframe: "15m",
        source: "mean_reversion",
        evaluation: { status: "no_trade", reason: { code: "no_boundary_touch" } },
        time: Date.now(),
        regime: "range",
        trends: { d1: "bullish", h4: "bullish", h1: "bearish", d1Gap: null, h4Gap: null, h1Gap: null },
      });

      const tools = buildTools(ctxWith("what about the range setup"));
      const get_predictions = findTool(tools, "get_predictions");
      const raw = await get_predictions.run({});
      const entries = JSON.parse(raw as string) as Array<Record<string, unknown>>;
      const chfEntries = entries.filter((e) => e.pair === "USD/CHF" && e.timeframe === "15m");

      expect(chfEntries).toHaveLength(2);
      expect(chfEntries.map((e) => e.source).sort()).toEqual(["mean_reversion", "smc"]);
      vi.unstubAllEnvs();
    });

    it("leaves out an engine the operator switched off, so JUDE never talks about it", async () => {
      vi.stubEnv("RANGE_ENGINE_ENABLED", "false");
      const shared = {
        pair: "USD/CHF" as const,
        timeframe: "30m" as const,
        evaluation: { status: "no_trade" as const, reason: { code: "no_boundary_touch" as const } },
        time: Date.now(),
        regime: "range" as const,
        trends: { d1: "bullish" as const, h4: "bullish" as const, h1: "bearish" as const, d1Gap: null, h4Gap: null, h1Gap: null },
      };
      predictionStore.set("USD/CHF", "30m", { ...shared, source: "smc" });
      predictionStore.set("USD/CHF", "30m", { ...shared, source: "mean_reversion" });

      const get_predictions = findTool(buildTools(ctxWith("what's the read")), "get_predictions");
      const entries = JSON.parse((await get_predictions.run({})) as string) as Array<Record<string, unknown>>;

      expect(entries.filter((e) => e.pair === "USD/CHF" && e.timeframe === "30m").map((e) => e.source)).toEqual(["smc"]);
      vi.unstubAllEnvs();
    });
  });

  // Proves there's exactly one computation behind what chat, voice, and the dashboard
  // each show for the same signal -- not three independently-derived readings that
  // could quietly drift apart. get_signals and buildSignalAnnouncement both read
  // straight off the same stored Signal object; this asserts they agree.
  describe("get_signals -- single source of truth with voice", () => {
    it("exposes the same adx/rsi/direction/confidence/Signer B fields the Signal itself carries, and voice speaks the identical confidence number", async () => {
      const signal = buildSignal({
        id: "consistency-test-1",
        pair: "EUR/USD",
        direction: "long",
        confidence: 91,
        adx: 27.4,
        rsi: 58.3,
        signerBDirection: "long",
        signerBConfidence: 88,
      });
      signalStore.add(signal);

      const tools = buildTools(ctxWith("just checking"));
      const get_signals = findTool(tools, "get_signals");
      const raw = await get_signals.run({});
      const entries = JSON.parse(raw as string) as Array<Record<string, unknown>>;
      const entry = entries.find((s) => s.id === signal.id);

      expect(entry).toMatchObject({
        direction: signal.direction,
        confidence: signal.confidence,
        adx: signal.adx,
        rsi: signal.rsi,
        signerBDirection: signal.signerBDirection,
        signerBConfidence: signal.signerBConfidence,
      });

      const spoken = buildSignalAnnouncement(signal, 1);
      expect(spoken).toContain(`${Math.round(signal.confidence)} percent`);
    });

    it("attaches the current regime and a real setup quality breakdown when a matching prediction exists", async () => {
      const signal = buildSignal({ id: "regime-test-1", pair: "EUR/USD", timeframe: "15m" });
      signalStore.add(signal);
      predictionStore.set("EUR/USD", "15m", {
        pair: "EUR/USD",
        timeframe: "15m",
        source: "smc",
        evaluation: { status: "signal", signal },
        time: Date.now(),
        regime: "strong_uptrend",
        trends: { d1: "bullish", h4: "bullish", h1: "bullish", d1Gap: null, h4Gap: null, h1Gap: null },
      });

      const tools = buildTools(ctxWith("just checking"));
      const get_signals = findTool(tools, "get_signals");
      const raw = await get_signals.run({});
      const entries = JSON.parse(raw as string) as Array<Record<string, unknown>>;
      const entry = entries.find((s) => s.id === signal.id);

      expect(entry?.regime).toBe("strong_uptrend");
      expect(entry?.setupQuality).toMatchObject({ total: expect.any(Number) });
    });

    it("exposes source so JUDE can tell an SMC signal apart from a Range Engine (mean_reversion) one instead of defaulting to SMC", async () => {
      vi.stubEnv("RANGE_ENGINE_ENABLED", "true");
      const smcSignal = buildSignal({ id: "source-test-smc", pair: "EUR/USD", timeframe: "15m", source: "smc" });
      const rangeSignal = buildSignal({ id: "source-test-range", pair: "USD/CHF", timeframe: "15m", source: "mean_reversion" });
      signalStore.add(smcSignal);
      signalStore.add(rangeSignal);

      const tools = buildTools(ctxWith("just checking"));
      const get_signals = findTool(tools, "get_signals");
      const raw = await get_signals.run({});
      const entries = JSON.parse(raw as string) as Array<Record<string, unknown>>;

      expect(entries.find((s) => s.id === smcSignal.id)?.source).toBe("smc");
      expect(entries.find((s) => s.id === rangeSignal.id)?.source).toBe("mean_reversion");
      vi.unstubAllEnvs();
    });

    it("honestly reports regime/setupQuality as unavailable rather than guessing when no matching prediction exists", async () => {
      const signal = buildSignal({ id: "regime-test-2", pair: "USD/JPY", timeframe: "30m" });
      signalStore.add(signal);

      const tools = buildTools(ctxWith("just checking"));
      const get_signals = findTool(tools, "get_signals");
      const raw = await get_signals.run({});
      const entries = JSON.parse(raw as string) as Array<Record<string, unknown>>;
      const entry = entries.find((s) => s.id === signal.id);

      expect(entry?.regime).toBe("unavailable");
      expect(entry?.setupQuality).toBe("unavailable");
    });
  });

  describe("get_trade_journal", () => {
    it("reports an honest empty-history result rather than a fabricated win rate", async () => {
      const tools = buildTools(ctxWith("how have my trades been doing"));
      const get_trade_journal = findTool(tools, "get_trade_journal");
      const raw = await get_trade_journal.run({});
      const result = JSON.parse(raw as string) as { stats: { count: number; winRate: number; averageR: number | null } };

      expect(result.stats.count).toBe(0);
      expect(result.stats.winRate).toBe(0);
      expect(result.stats.averageR).toBeNull();
    });
  });
});
