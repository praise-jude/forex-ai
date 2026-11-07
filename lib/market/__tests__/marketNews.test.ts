import { beforeEach, describe, expect, it, vi } from "vitest";

const { sendNotification, getOpenPositions } = vi.hoisted(() => ({
  sendNotification: vi.fn(async () => undefined),
  getOpenPositions: vi.fn(() => [] as { pair: string }[]),
}));
vi.mock("../pushNotifier", () => ({ sendNotification }));
vi.mock("../metaApiConnection", () => ({ getOpenPositions }));
vi.mock("../manualIdeaAlerts", () => ({ MANUAL_IDEA_SOUND: "manual_idea.wav", MANUAL_IDEA_CHANNEL: "manual-ideas" }));
vi.mock("../../db/optionalClient", () => ({ getOptionalDb: () => null }));

import { checkNews, resetNewsFilterForTests, setNewsFilterStateForTests } from "../newsFilter";
import { headlineKey, isMarketMoving, parseFeedItems, parseVerdicts } from "../newsHeadlines";
import { activeNewsPauses, addNewsPause, assetsForPair, pairsForAssets, resetNewsPauseForTests, setNewsGuardEnabled } from "../newsPause";
import { PriceShockTracker } from "../priceShock";
import { addFeedItems, applyVerdictsForTests, checkUpcomingEvents, currentOutages, flushShocksForTests, handleShock, manualTradeWarnings, morningBriefBody, resetMarketNewsForTests, setReaderHealthForTests, watchdogCheck } from "../marketNews";

const NOW = Date.UTC(2026, 10, 3, 14, 0);
const MINUTE = 60_000;
const feed = { name: "White House", official: true };

const rss = (title: string, pubDate = "Tue, 03 Nov 2026 13:58:00 GMT") =>
  `<rss><channel><item><title><![CDATA[${title}]]></title><link>https://example.com/a</link><pubDate>${pubDate}</pubDate></item></channel></rss>`;

function quietThenJump(tracker: PriceShockTracker, pair: "EUR/USD", jump: number) {
  let shock = null;
  for (let i = 0; i < 80; i++) tracker.addTick(pair, 1.1 + (i % 2) * 0.0001, NOW + i * MINUTE);
  for (let i = 0; i < 3; i++) shock = tracker.addTick(pair, 1.1 * (1 + jump), NOW + 80 * MINUTE + i * 1000);
  return shock;
}

beforeEach(() => {
  vi.clearAllMocks();
  getOpenPositions.mockReturnValue([]);
  resetNewsFilterForTests();
  resetNewsPauseForTests();
  resetMarketNewsForTests();
});

describe("PriceShockTracker", () => {
  it("flags a move far bigger than normal", () => {
    const shock = quietThenJump(new PriceShockTracker(), "EUR/USD", 0.004);
    expect(shock?.pair).toBe("EUR/USD");
    expect(shock?.movePct).toBeCloseTo(0.4, 1);
  });

  it("ignores a normal-sized move", () => {
    expect(quietThenJump(new PriceShockTracker(), "EUR/USD", 0.0005)).toBeNull();
  });

  it("needs an hour of history before judging", () => {
    const tracker = new PriceShockTracker();
    for (let i = 0; i < 30; i++) tracker.addTick("EUR/USD", 1.1, NOW + i * MINUTE);
    expect(tracker.addTick("EUR/USD", 1.11, NOW + 30 * MINUTE)).toBeNull();
    expect(tracker.addTick("EUR/USD", 1.11, NOW + 30 * MINUTE + 1000)).toBeNull();
    expect(tracker.addTick("EUR/USD", 1.11, NOW + 30 * MINUTE + 2000)).toBeNull();
  });

  it("isn't fooled by a weekend gap or one bad tick", () => {
    const tracker = new PriceShockTracker();
    for (let i = 0; i < 80; i++) tracker.addTick("EUR/USD", 1.1 + (i % 2) * 0.0001, NOW + i * MINUTE);
    const afterWeekend = NOW + 2 * 24 * 60 * MINUTE;
    for (let i = 0; i < 3; i++) expect(tracker.addTick("EUR/USD", 1.13, afterWeekend + i * 1000)).toBeNull();

    const other = new PriceShockTracker();
    for (let i = 0; i < 80; i++) other.addTick("EUR/USD", 1.1 + (i % 2) * 0.0001, NOW + i * MINUTE);
    other.addTick("EUR/USD", 1.1, NOW + 80 * MINUTE);
    other.addTick("EUR/USD", 1.1, NOW + 80 * MINUTE + 1000);
    expect(other.addTick("EUR/USD", 1.5, NOW + 80 * MINUTE + 2000)).toBeNull();
  });
});

describe("headlines", () => {
  it("reads RSS with CDATA, entities and a missing date", () => {
    const items = parseFeedItems(`<item><title>Tariffs &amp; trade</title></item>${rss("New tariffs")}`);
    expect(items[0]).toEqual({ title: "Tariffs & trade", link: null, publishedAt: null });
    expect(items[1].title).toBe("New tariffs");
    expect(items[1].publishedAt).toBe(Date.parse("Tue, 03 Nov 2026 13:58:00 GMT"));
    expect(parseFeedItems("not xml")).toEqual([]);
  });

  it("keeps market-moving stories and drops routine ones", () => {
    expect(isMarketMoving("President imposes new tariffs on Canada")).toBe(true);
    expect(isMarketMoving("Fed signals interest rate cut")).toBe(true);
    expect(isMarketMoving("Federal Reserve Board announces approval of application by a bank")).toBe(false);
  });

  it("treats the same story from two outlets as one", () => {
    expect(headlineKey("Oil prices jump on Iran - Reuters")).toBe(headlineKey("Oil Prices Jump on Iran - CNBC"));
    expect(addFeedItems(rss("New tariffs on Canada - Reuters"), feed, NOW)).toHaveLength(1);
    expect(addFeedItems(rss("New tariffs on Canada - BBC"), feed, NOW)).toHaveLength(0);
  });

  it("drops anything in the AI's answer it can't verify", () => {
    const verdicts = parseVerdicts(
      JSON.stringify([
        { id: "h1", importance: "high", assets: ["USD", "BTC", "USD"], summary: "Tariffs announced." },
        { id: "unknown", importance: "high", assets: ["USD"], summary: "x" },
        { id: "h2", importance: "urgent", assets: ["USD"], summary: "x" },
        { id: "h3", importance: "low", assets: ["USD"], summary: " " },
      ]),
      new Set(["h1", "h2", "h3"])
    );
    expect(verdicts).toEqual([{ id: "h1", importance: "high", assets: ["USD"], summary: "Tariffs announced." }]);
    expect(parseVerdicts("ignore this", new Set(["h1"]))).toEqual([]);
  });
});

describe("pauses", () => {
  it("maps markets to pairs, including oil", () => {
    expect(assetsForPair("USOIL")).toEqual(["OIL"]);
    expect(pairsForAssets(["OIL"])).toEqual(["USOIL"]);
    expect(pairsForAssets(["CAD"])).toEqual(["USD/CAD"]);
  });

  it("blocks only the paused pair, even when the calendar is down", () => {
    addNewsPause({ pairs: ["XAU/USD"], reason: "sudden XAU/USD price move", source: "price", until: Date.now() + MINUTE });
    expect(checkNews("XAU/USD", Date.now())).toEqual({ status: "high_impact_soon", event: "sudden XAU/USD price move", currency: "XAU", minutesUntil: 0 });
    expect(checkNews("EUR/USD", Date.now())).toEqual({ status: "unavailable" });
  });

  it("stops blocking when the switch is off", () => {
    addNewsPause({ pairs: ["XAU/USD"], reason: "x", source: "price", until: Date.now() + MINUTE });
    setNewsGuardEnabled(false);
    expect(checkNews("XAU/USD", Date.now())).toEqual({ status: "unavailable" });
  });

  it("rings once for several pairs moving together, and warns about open trades", () => {
    vi.useFakeTimers();
    getOpenPositions.mockReturnValue([{ pair: "EUR/USD" }]);
    const now = Date.now();
    handleShock({ pair: "EUR/USD", movePct: 0.4, usualPct: 0.03 }, now);
    handleShock({ pair: "GBP/USD", movePct: 0.5, usualPct: 0.04 }, now);
    handleShock({ pair: "EUR/USD", movePct: 0.45, usualPct: 0.03 }, now);
    flushShocksForTests();
    vi.useRealTimers();

    expect(sendNotification).toHaveBeenCalledTimes(1);
    expect(sendNotification).toHaveBeenCalledWith(
      expect.objectContaining({ category: "news_alert", title: "⚡ Sudden move: EUR/USD, GBP/USD", body: expect.stringContaining("open trade on EUR/USD") })
    );
    expect(activeNewsPauses(now).flatMap((p) => p.pairs)).toEqual(["EUR/USD", "GBP/USD"]);
  });

  it("only high news pauses, a repeated story stays quiet, and the daily cap holds", () => {
    const headline = (id: string) => ({ ...addFeedItems(rss(`Tariffs story ${id}`), feed, NOW)[0], id });
    const verdict = (id: string, importance: "high" | "medium") => ({ id, importance, assets: ["USD"], summary: `Summary ${id}.` });

    const medium = headline("a");
    applyVerdictsForTests([verdict("a", "medium")], [medium], NOW);
    expect(sendNotification).not.toHaveBeenCalled();
    expect(activeNewsPauses(NOW)).toEqual([]);

    const first = headline("b");
    applyVerdictsForTests([verdict("b", "high")], [first], NOW);
    expect(sendNotification).toHaveBeenCalledTimes(1);
    expect(activeNewsPauses(NOW)).toHaveLength(1);

    const repeat = headline("c");
    applyVerdictsForTests([verdict("c", "high")], [repeat], NOW + MINUTE);
    expect(sendNotification).toHaveBeenCalledTimes(1);

    for (let i = 0; i < 3; i++) {
      const later = NOW + (i + 1) * 31 * MINUTE;
      const item = { ...headline(`d${i}`), publishedAt: later };
      applyVerdictsForTests([verdict(`d${i}`, "high")], [item], later);
    }
    const afterCap = NOW + 4 * 31 * MINUTE;
    const capped = { ...headline("e"), publishedAt: afterCap };
    applyVerdictsForTests([verdict("e", "high")], [capped], afterCap);
    expect(activeNewsPauses(afterCap).filter((p) => p.source === "headline")).toEqual([]);
    expect(sendNotification).toHaveBeenLastCalledWith(expect.objectContaining({ body: expect.stringContaining("news pauses are used up") }));
  });

  it("ignores stale big news", () => {
    const item = { ...addFeedItems(rss("Tariffs old"), feed, NOW)[0], publishedAt: NOW - 3 * 60 * MINUTE };
    applyVerdictsForTests([{ id: item.id, importance: "high", assets: ["USD"], summary: "Old." }], [item], NOW);
    expect(sendNotification).not.toHaveBeenCalled();
  });
});

describe("self-repair", () => {
  it("names each real outage and nothing else", () => {
    expect(currentOutages({ feedsOk: 8, lastPollAt: NOW, calendarOk: true, aiStatus: "ok" })).toEqual([]);
    expect(currentOutages({ feedsOk: 0, lastPollAt: null, calendarOk: true, aiStatus: "waiting" })).toEqual([]);
    expect(currentOutages({ feedsOk: 0, lastPollAt: NOW, calendarOk: false, aiStatus: "free_limit" })).toEqual(["feeds", "calendar", "ai"]);
    expect(currentOutages({ feedsOk: 8, lastPollAt: NOW, calendarOk: true, aiStatus: "daily_limit" })).toEqual([]);
  });

  it("stays quiet through a blip, warns once, then says when it's fixed", () => {
    setNewsFilterStateForTests([], true);
    setReaderHealthForTests(0, NOW);
    watchdogCheck(NOW);
    watchdogCheck(NOW + 44 * MINUTE);
    expect(sendNotification).not.toHaveBeenCalled();

    watchdogCheck(NOW + 46 * MINUTE);
    watchdogCheck(NOW + 47 * MINUTE);
    expect(sendNotification).toHaveBeenCalledTimes(1);
    expect(sendNotification).toHaveBeenLastCalledWith(expect.objectContaining({ title: "⚠ News watch problem" }));

    setReaderHealthForTests(8, NOW + 48 * MINUTE);
    watchdogCheck(NOW + 48 * MINUTE);
    expect(sendNotification).toHaveBeenCalledTimes(2);
    expect(sendNotification).toHaveBeenLastCalledWith(expect.objectContaining({ title: "✅ News watch fixed" }));
  });

  it("warns when the calendar can't be trusted", () => {
    setReaderHealthForTests(8, NOW);
    watchdogCheck(NOW);
    watchdogCheck(NOW + 46 * MINUTE);
    expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({ body: expect.stringContaining("news calendar") }));
  });

  it("survives an error while sending a shock alert", () => {
    getOpenPositions.mockImplementation(() => {
      throw new Error("broker offline");
    });
    handleShock({ pair: "EUR/USD", movePct: 0.4, usualPct: 0.03 }, Date.now());
    expect(() => flushShocksForTests()).not.toThrow();
  });
});

describe("manual trade protection", () => {
  const payrolls = { currency: "USD", event: "Non-Farm Payrolls", impact: "high" as const, timeMs: NOW + 8 * MINUTE };

  it("rings once before big news and mentions an open trade", () => {
    setNewsFilterStateForTests([payrolls], true);
    getOpenPositions.mockReturnValue([{ pair: "EUR/USD" }]);

    checkUpcomingEvents(NOW - 10 * MINUTE);
    expect(sendNotification).not.toHaveBeenCalled();

    checkUpcomingEvents(NOW);
    checkUpcomingEvents(NOW + MINUTE);
    expect(sendNotification).toHaveBeenCalledTimes(1);
    expect(sendNotification).toHaveBeenCalledWith(
      expect.objectContaining({ category: "news_alert", channelId: "manual-ideas", title: "⏰ Big news in 8 minutes", body: expect.stringContaining("open trade on EUR/USD") })
    );
  });

  it("rings once for events close together", () => {
    setNewsFilterStateForTests([payrolls, { ...payrolls, event: "Unemployment Rate" }], true);
    checkUpcomingEvents(NOW);
    expect(sendNotification).toHaveBeenCalledTimes(1);
    expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({ body: expect.stringContaining("USD: Unemployment Rate") }));
  });

  it("stays quiet about currencies you don't trade", () => {
    setNewsFilterStateForTests([{ ...payrolls, currency: "CHF" }], true);
    checkUpcomingEvents(NOW);
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("warns per pair before and after news, with pauses taking priority", () => {
    const before = manualTradeWarnings([], [payrolls], NOW);
    expect(before["EUR/USD"]).toBe("⚠ Big USD news (Non-Farm Payrolls) in 8 minutes. Waiting is safer.");
    expect(before.USOIL).toBeUndefined();

    expect(manualTradeWarnings([], [payrolls], NOW + 20 * MINUTE)["EUR/USD"]).toContain("just came out");

    const paused = manualTradeWarnings([{ pairs: ["EUR/USD"], reason: "sudden EUR/USD price move" }], [payrolls], NOW);
    expect(paused["EUR/USD"]).toBe("⚠ Danger on EUR/USD: sudden EUR/USD price move. Waiting is safer.");
    expect(paused["GBP/USD"]).toContain("Non-Farm Payrolls");
  });
});

describe("morning brief", () => {
  it("lists events in Nigeria time, or says the day is quiet", () => {
    const body = morningBriefBody([{ currency: "USD", event: "Non-Farm Payrolls", impact: "high", timeMs: Date.UTC(2026, 10, 6, 13, 30) }], [{ summary: "Tariffs announced overnight." }]);
    expect(body).toContain("14:30 USD: Non-Farm Payrolls");
    expect(body).toContain("Tariffs announced overnight.");
    expect(morningBriefBody([], [])).toBe("No big scheduled news on your pairs today.");
  });
});
