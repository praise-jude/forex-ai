import { describe, expect, it } from "vitest";
import { ideasToAlert, manualIdeaMessage, MANUAL_IDEA_ALERT_COOLDOWN_MS } from "../manualIdeaAlerts";
import type { ManualIdea } from "../manualIdeas";

const idea = (pair: ManualIdea["pair"], direction: "long" | "short", confidence = 64): ManualIdea => ({ pair, timeframe: "15m", direction, confidence, kind: "near_miss" });

describe("ideasToAlert", () => {
  it("rings for an idea never alerted before", () => {
    expect(ideasToAlert([idea("EUR/USD", "long")], new Map(), 1_000)).toHaveLength(1);
  });

  it("stays quiet for the same pair+direction inside the cooldown, rings again after it", () => {
    const sent = new Map([["EUR/USD:long", 1_000]]);
    expect(ideasToAlert([idea("EUR/USD", "long")], sent, 1_000 + MANUAL_IDEA_ALERT_COOLDOWN_MS - 1)).toHaveLength(0);
    expect(ideasToAlert([idea("EUR/USD", "long")], sent, 1_000 + MANUAL_IDEA_ALERT_COOLDOWN_MS)).toHaveLength(1);
  });

  it("treats the opposite direction on the same pair as a new idea", () => {
    const sent = new Map([["EUR/USD:long", 1_000]]);
    expect(ideasToAlert([idea("EUR/USD", "short")], sent, 2_000).map((i) => i.direction)).toEqual(["short"]);
  });
});

describe("manualIdeaMessage", () => {
  it("names the side, pair and score and says it's below the autopilot floor", () => {
    const m = manualIdeaMessage(idea("USOIL", "short", 66), 70);
    expect(m.title).toBe("✋ Jude, place a trade: SELL USOIL · 66%");
    expect(m.body).toMatch(/Below the autopilot's 70% floor/);
    expect(m.body).toMatch(/always keep the stop loss/);
  });
});
