import { afterEach, describe, expect, it } from "vitest";
import { loadExecutionConfig } from "../executionConfig";

const ENV_VARS = [
  "RISK_PER_TRADE_PCT",
  "MAX_CONCURRENT_POSITIONS",
  "MAX_CORRELATED_POSITIONS",
  "MAX_DAILY_LOSS_PCT",
  "MAX_TRADES_PER_DAY",
  "MAX_CONSECUTIVE_LOSSES",
  "COOLDOWN_MINUTES",
  "MAX_SPREAD_FRACTION_OF_STOP",
  "BREAK_EVEN_TRIGGER_R",
  "TRAILING_ARM_TRIGGER_R",
  "TRAILING_DISTANCE_FRACTION_OF_STOP",
  "POSITION_MANAGEMENT_ENABLED",
  "PARTIAL_CLOSE_ENABLED",
  "PARTIAL_CLOSE_FRACTION",
  "M5_CONFIRMATION_ENABLED",
  "CONFIDENCE_SIZING_ENABLED",
  "RISK_MULTIPLIER_BUY",
  "RISK_MULTIPLIER_STRONG_BUY",
  "CONFLUENCE_SIZING_ENABLED",
  "RANGE_ENGINE_ENABLED",
  "DE_ESCALATION_ENABLED",
  "DE_ESCALATION_FRACTION",
  "DE_ESCALATION_SIZE_MULTIPLIER",
  "ADAPTIVE_ENGINE_SIZING_ENABLED",
  "SESSION_EDGE_SIZING_ENABLED",
  "EDGE_MIN_SAMPLES",
  "ALERT_WEBHOOK_URL",
  "KILL_SWITCH_FILE",
  "UNRESTRICTED_MANUAL_TRADING",
  "DEMO_RISK_PER_TRADE_PCT",
  "DEMO_MAX_CONCURRENT_POSITIONS",
  "DEMO_MAX_CORRELATED_POSITIONS",
  "DEMO_MAX_DAILY_LOSS_PCT",
  "DEMO_MAX_TRADES_PER_DAY",
  "DEMO_MAX_CONSECUTIVE_LOSSES",
  "DEMO_COOLDOWN_MINUTES",
  "DEMO_MAX_SPREAD_FRACTION_OF_STOP",
  "DEMO_BREAK_EVEN_TRIGGER_R",
  "DEMO_TRAILING_ARM_TRIGGER_R",
  "DEMO_TRAILING_DISTANCE_FRACTION_OF_STOP",
  "DEMO_POSITION_MANAGEMENT_ENABLED",
  "DEMO_PARTIAL_CLOSE_ENABLED",
  "DEMO_PARTIAL_CLOSE_FRACTION",
  "DEMO_M5_CONFIRMATION_ENABLED",
  "DEMO_CONFIDENCE_SIZING_ENABLED",
  "DEMO_RISK_MULTIPLIER_BUY",
  "DEMO_RISK_MULTIPLIER_STRONG_BUY",
  "DEMO_CONFLUENCE_SIZING_ENABLED",
  "DEMO_RANGE_ENGINE_ENABLED",
  "DEMO_DE_ESCALATION_ENABLED",
  "DEMO_DE_ESCALATION_FRACTION",
  "DEMO_DE_ESCALATION_SIZE_MULTIPLIER",
  "DEMO_ADAPTIVE_ENGINE_SIZING_ENABLED",
  "DEMO_SESSION_EDGE_SIZING_ENABLED",
  "DEMO_EDGE_MIN_SAMPLES",
  "DEMO_ALERT_WEBHOOK_URL",
  "KILL_SWITCH_FILE_DEMO",
];

describe("loadExecutionConfig", () => {
  afterEach(() => {
    for (const name of ENV_VARS) delete process.env[name];
  });

  it("defaults to the same values for live and demo when nothing is set", () => {
    expect(loadExecutionConfig("live")).toEqual({
      riskPerTradePct: 0.25,
      autopilotMinLotMaxRiskPct: 2,
      limitEntryEnabled: false,
      limitEntryBars: 2,
      autopilotSources: [],
      tokyoRiskPerTradePct: 0.25,
      growthLadderEnabled: false,
      growthLadderMaxRiskPct: 1.5,
      londonStopMultiple: 1,
      breakoutCorrelationCapEnabled: false,
      breakoutOneOpenPerPair: false,
      maxWeeklyLossPct: 0,
      failedBreakoutCooldownMin: 0,
      maxConcurrentPositions: 3,
      maxCorrelatedPositions: 1,
      maxDailyLossPct: 1,
      maxTradesPerDay: 100,
      maxConsecutiveLosses: 3,
      cooldownMinutes: 30,
        maxSpreadFractionOfStop: 0.2,
        maxPriceDriftFractionOfStop: 0.15,
        breakEvenTriggerR: 1.0,
        trailingArmTriggerR: 1.5,
        trailingDistanceFractionOfStop: 1.0,
      positionManagementEnabled: true,
      partialCloseEnabled: false,
      equityBrakeEnabled: false,
      spreadGateEnabled: false,
      breakoutProtectionEnabled: false,
      breakoutPartialAtR: 1.0,
      breakoutSameBetStrict: true,
      partialCloseFraction: 0.5,
      m5ConfirmationEnabled: true,
      confidenceSizingEnabled: false,
      riskMultiplierBuy: 1.0,
      riskMultiplierStrongBuy: 1.5,
      confluenceSizingEnabled: false,
      rangeEngineEnabled: false,
      trendContinuationEnabled: false,
      deEscalationEnabled: true,
      deEscalationFraction: 0.5,
      deEscalationSizeMultiplier: 0.5,
      adaptiveEngineSizingEnabled: true,
      sessionEdgeSizingEnabled: true,
      edgeMinSamples: 10,
      alertWebhookUrl: undefined,
      killSwitchFile: ".trading-paused",
      unrestrictedManualTrading: false,
    });
    expect(loadExecutionConfig("demo")).toEqual({
      riskPerTradePct: 0.25,
      autopilotMinLotMaxRiskPct: 2,
      limitEntryEnabled: false,
      limitEntryBars: 2,
      autopilotSources: [],
      tokyoRiskPerTradePct: 0.25,
      growthLadderEnabled: false,
      growthLadderMaxRiskPct: 1.5,
      londonStopMultiple: 1,
      breakoutCorrelationCapEnabled: false,
      breakoutOneOpenPerPair: false,
      maxWeeklyLossPct: 0,
      failedBreakoutCooldownMin: 0,
      maxConcurrentPositions: 3,
      maxCorrelatedPositions: 1,
      maxDailyLossPct: 1,
      maxTradesPerDay: 100,
      maxConsecutiveLosses: 3,
      cooldownMinutes: 30,
      maxSpreadFractionOfStop: 0.2,
      maxPriceDriftFractionOfStop: 0.15,
      breakEvenTriggerR: 1.0,
      trailingArmTriggerR: 1.5,
      trailingDistanceFractionOfStop: 1.0,
      positionManagementEnabled: true,
      partialCloseEnabled: false,
      equityBrakeEnabled: false,
      spreadGateEnabled: false,
      breakoutProtectionEnabled: false,
      breakoutPartialAtR: 1.0,
      breakoutSameBetStrict: true,
      unrestrictedManualTrading: false,
      partialCloseFraction: 0.5,
      m5ConfirmationEnabled: true,
      confidenceSizingEnabled: false,
      riskMultiplierBuy: 1.0,
      riskMultiplierStrongBuy: 1.5,
      confluenceSizingEnabled: false,
      rangeEngineEnabled: false,
      trendContinuationEnabled: false,
      deEscalationEnabled: true,
      deEscalationFraction: 0.5,
      deEscalationSizeMultiplier: 0.5,
      adaptiveEngineSizingEnabled: true,
      sessionEdgeSizingEnabled: true,
      edgeMinSamples: 10,
      alertWebhookUrl: undefined,
      killSwitchFile: ".trading-paused-demo",
    });
  });

  it("demo inherits the spread tolerance from live", () => {
    process.env.MAX_SPREAD_FRACTION_OF_STOP = "0.3";
    expect(loadExecutionConfig("live").maxSpreadFractionOfStop).toBe(0.3);
    expect(loadExecutionConfig("demo").maxSpreadFractionOfStop).toBe(0.3); // inherits live
  });

  it("inherits position-management thresholds from live unless a DEMO_ value is set", () => {
    process.env.BREAK_EVEN_TRIGGER_R = "0.5";
    process.env.DEMO_TRAILING_ARM_TRIGGER_R = "2.5";
    expect(loadExecutionConfig("live").breakEvenTriggerR).toBe(0.5);
    expect(loadExecutionConfig("demo").breakEvenTriggerR).toBe(0.5); // inherits live
    expect(loadExecutionConfig("live").trailingArmTriggerR).toBe(1.5); // falls back to the shared default
    expect(loadExecutionConfig("demo").trailingArmTriggerR).toBe(2.5);
  });

  it("treats POSITION_MANAGEMENT_ENABLED=false (and other falsy strings) as disabled, anything else as enabled", () => {
    process.env.POSITION_MANAGEMENT_ENABLED = "false";
    expect(loadExecutionConfig("live").positionManagementEnabled).toBe(false);
    process.env.POSITION_MANAGEMENT_ENABLED = "0";
    expect(loadExecutionConfig("live").positionManagementEnabled).toBe(false);
    process.env.POSITION_MANAGEMENT_ENABLED = "true";
    expect(loadExecutionConfig("live").positionManagementEnabled).toBe(true);
    expect(loadExecutionConfig("demo").positionManagementEnabled).toBe(true); // unset -- falls back to the default
  });

  it("demo inherits the live value of any setting that has no DEMO_ twin, and an explicit DEMO_ value still wins", () => {
    process.env.MAX_CONCURRENT_POSITIONS = "2";
    process.env.MAX_DAILY_LOSS_PCT = "0.5";
    process.env.POSITION_MANAGEMENT_ENABLED = "false";
    expect(loadExecutionConfig("demo").maxConcurrentPositions).toBe(2);
    expect(loadExecutionConfig("demo").maxDailyLossPct).toBe(0.5);
    expect(loadExecutionConfig("demo").positionManagementEnabled).toBe(false);
    process.env.DEMO_MAX_CONCURRENT_POSITIONS = "5";
    expect(loadExecutionConfig("demo").maxConcurrentPositions).toBe(5);
    expect(loadExecutionConfig("live").maxConcurrentPositions).toBe(2);
  });

  it("reads DEMO_-prefixed vars independently of the live ones", () => {
    process.env.RISK_PER_TRADE_PCT = "2";
    process.env.DEMO_RISK_PER_TRADE_PCT = "10";

    expect(loadExecutionConfig("live").riskPerTradePct).toBe(2);
    expect(loadExecutionConfig("demo").riskPerTradePct).toBe(10);
  });

  it("inherits live's configured value, not the plain default, when a DEMO_ var is unset", () => {
    process.env.MAX_CONCURRENT_POSITIONS = "10"; // live tuned way up
    expect(loadExecutionConfig("demo").maxConcurrentPositions).toBe(10); // demo follows live
  });

  it("inherits the cooldown settings from live unless a DEMO_ value is set", () => {
    process.env.MAX_CONSECUTIVE_LOSSES = "5";
    process.env.DEMO_COOLDOWN_MINUTES = "10";

    expect(loadExecutionConfig("live").maxConsecutiveLosses).toBe(5);
    expect(loadExecutionConfig("demo").maxConsecutiveLosses).toBe(5); // inherits live
    expect(loadExecutionConfig("live").cooldownMinutes).toBe(30);
    expect(loadExecutionConfig("demo").cooldownMinutes).toBe(10);
  });

  it("respects a custom KILL_SWITCH_FILE_DEMO path", () => {
    process.env.KILL_SWITCH_FILE_DEMO = ".custom-demo-pause";
    expect(loadExecutionConfig("demo").killSwitchFile).toBe(".custom-demo-pause");
  });

  it("inherits the confidence-sizing settings from live unless a DEMO_ value is set", () => {
    process.env.CONFIDENCE_SIZING_ENABLED = "true";
    process.env.RISK_MULTIPLIER_BUY = "1.2";
    process.env.DEMO_RISK_MULTIPLIER_STRONG_BUY = "2";

    expect(loadExecutionConfig("live").confidenceSizingEnabled).toBe(true);
    expect(loadExecutionConfig("demo").confidenceSizingEnabled).toBe(true); // inherits live
    expect(loadExecutionConfig("live").riskMultiplierBuy).toBe(1.2);
    expect(loadExecutionConfig("demo").riskMultiplierBuy).toBe(1.2); // inherits live
    expect(loadExecutionConfig("live").riskMultiplierStrongBuy).toBe(1.5); // falls back to the shared default
    expect(loadExecutionConfig("demo").riskMultiplierStrongBuy).toBe(2);
  });

  it("inherits the confluence-sizing toggle from live", () => {
    process.env.CONFLUENCE_SIZING_ENABLED = "true";
    expect(loadExecutionConfig("live").confluenceSizingEnabled).toBe(true);
    expect(loadExecutionConfig("demo").confluenceSizingEnabled).toBe(true); // inherits live
  });

  it("falls back to 1.0 (no scaling) for a non-positive or non-numeric multiplier, never the operator's stray value", () => {
    process.env.RISK_MULTIPLIER_BUY = "0";
    expect(loadExecutionConfig("live").riskMultiplierBuy).toBe(1.0);
    process.env.RISK_MULTIPLIER_BUY = "-2";
    expect(loadExecutionConfig("live").riskMultiplierBuy).toBe(1.0);
    process.env.RISK_MULTIPLIER_STRONG_BUY = "not-a-number";
    expect(loadExecutionConfig("live").riskMultiplierStrongBuy).toBe(1.0);
  });
});
