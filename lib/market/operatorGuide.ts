/**
 * The "How to use" guide (operator request 2026-11-11, before a break: "a small button for a
 * manual on how to operate this autopilot"). Plain words, no settings read -- if a default
 * changes, update this text too. The mobile app keeps a copy in src/lib/operatorGuide.ts.
 */

export interface GuideSection {
  title: string;
  lines: string[];
}

export const OPERATOR_GUIDE: GuideSection[] = [
  {
    title: "What the autopilot does",
    lines: [
      "London breakout: 8am – noon Nigeria time, at 1% risk per trade.",
      "Tokyo breakout: 1am – 5am Nigeria time, at 0.25% risk per trade (its own ON/OFF button).",
      "Five pairs: GBP/USD, EUR/USD, AUD/USD, AUD/JPY, USD/CAD. Weekdays only — forex is closed at weekends.",
      "Every trade has a stop loss and a target 1.5 times the stop, set at the broker the moment it opens.",
      "About 4 in 10 trades win. It makes money because each win is bigger than each loss.",
    ],
  },
  {
    title: "Your daily routine",
    lines: [
      "Nothing. Both strategies start and stop by themselves every day.",
      "Do not close autopilot trades early, even when they are in profit — closing early is what turns a winning plan into a losing one.",
      "Every Monday at 9am you get the scorecard on your phone and Telegram. \"Too early\" or \"On track\" means do nothing.",
    ],
  },
  {
    title: "The buttons",
    lines: [
      "Engine mode: keep it on LIVE. ANALYSIS means it watches but never trades.",
      "Autopilot lock: stops all autopilot trades until you unlock it.",
      "Risk per trade: keep 1%. Never above 2% on this account.",
      "Same-bet guard: OFF = every London signal fires. ON = skips a trade that repeats the bet of one already open (fewer trades, smaller losing days).",
      "Tokyo (night): ON = also trades 1am – 5am. Leave it ON unless Tokyo keeps losing for several weeks.",
      "STOP / Emergency stop: only for a real emergency — it closes or blocks everything.",
    ],
  },
  {
    title: "When you get an alert",
    lines: [
      "\"ANALYSIS\" after a restart: wait 3 minutes — it returns to LIVE by itself. If it doesn't, switch Engine mode back to LIVE.",
      "\"Autopilot locked\" / daily loss limit: it stops for the rest of the day on purpose. Wait for the next day.",
      "\"MT5 disconnected\": wait — it reconnects by itself, usually within minutes.",
      "Never change your MT5 password while away — the autopilot can't log in until MetaApi gets the new one.",
      "If you deposit or withdraw money, press \"I deposited / withdrew\" so the daily loss limit stays correct.",
    ],
  },
  {
    title: "Backtesting (a health check, not needed for trading)",
    lines: [
      "The autopilot trades without any backtest. The backtest only replays past prices to check the strategy still works.",
      "Run it about once a month, on a Saturday or Sunday only (on weekdays it can disturb the live connection).",
      "Choose London breakout or Tokyo breakout, all five pairs, then run 90 days and 180 days, one at a time.",
      "Profit factor above 1.0 in both = healthy, leave it. Below 1.0 = switch that strategy OFF and get help.",
    ],
  },
  {
    title: "Golden rules",
    lines: [
      "Always keep the stop loss. Never move it further away.",
      "Losing days and losing weeks are normal. Judge the autopilot over months, not days.",
      "If the Monday scorecard ever says \"well below test\", press Autopilot lock and wait until you can get help.",
    ],
  },
];
