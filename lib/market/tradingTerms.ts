/**
 * Plain-words trading dictionary for a beginner, shown beside the manual trade fields and in
 * the Trading words card. Mirrored in forex-ai-mobile's lib/market/tradingTerms.ts.
 */

export const TRADING_TERMS = {
  stopLoss: {
    title: "Stop loss",
    meaning: "The price where your trade closes by itself so a loss can't keep growing.",
    example: "Buy gold at 2,000 with a stop at 1,990. If gold falls to 1,990, the trade closes and you take that planned loss.",
  },
  takeProfit: {
    title: "Take profit",
    meaning: "The price where your trade closes by itself and keeps your profit.",
    example: "Buy gold at 2,000 with a take profit at 2,015. If gold reaches 2,015, the trade closes with your win.",
  },
  rewardToRisk: {
    title: "Reward-to-risk",
    meaning: "How much you aim to make compared with how much you could lose. Higher means one win can pay for more losses.",
    example: "Risk $5 to make $7.50 and that is 1.5×. You could then lose more often than you win and still come out level.",
  },
  riskPercent: {
    title: "Risk %",
    meaning: "The part of your account you are willing to lose on one trade.",
    example: "1% of a $500 account is $5, so a normal loss on that trade is about $5.",
  },
  pip: {
    title: "Pip",
    meaning: "A tiny unit of price movement. For most forex pairs it is the fourth number after the point.",
    example: "EUR/USD moving from 1.1000 to 1.1010 is 10 pips.",
  },
  lot: {
    title: "Lot",
    meaning: "The size of your trade. A bigger lot makes each price move worth more money, for wins and losses.",
    example: "On EUR/USD, 0.01 lot makes about $0.10 per pip. 0.10 lot makes about $1 per pip.",
  },
  margin: {
    title: "Margin",
    meaning: "Money the broker sets aside from your account while a trade is open. You get it back when the trade closes.",
    example: "If a trade uses $20 of margin on a $500 account, $480 is left free for other trades.",
  },
  spread: {
    title: "Spread",
    meaning: "The small gap between the buy price and the sell price. It is a trading cost, so every trade starts slightly behind.",
    example: "If the sell price is 1.1000 and the buy price is 1.1002, the spread is 2 pips.",
  },
  sideways: {
    title: "Sideways market",
    meaning: "Price is moving up and down inside a zone with no clear direction. Trades often stop out more easily here.",
    example: "Gold bouncing between 2,000 and 2,010 for hours is moving sideways.",
  },
  confidence: {
    title: "Confidence",
    meaning: "The app's score for how good a setup looks. It is not the chance of winning.",
    example: "A 70% setup can still lose, which is why every trade needs a stop loss.",
  },
} as const;

export type TradingTerm = keyof typeof TRADING_TERMS;
export const TRADING_TERM_KEYS = Object.keys(TRADING_TERMS) as TradingTerm[];
