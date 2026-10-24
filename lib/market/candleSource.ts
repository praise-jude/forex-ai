/**
 * The one thing seedHistory.ts, higherTimeframeRefresh.ts and metaApiConnection.ts's REST
 * refreshers actually need from a broker account: "give me `limit` candles ending at
 * `startTime`". MetaApi's MetatraderAccount satisfies this structurally (it's a subset of
 * its real getHistoricalCandles signature), and so does the MT5 bridge's own adapter (see
 * backends/mt5Bridge/bridgeConnection.ts) -- which is what lets every REST-candle path in
 * this app run unchanged on either backend, instead of each growing its own bridge branch.
 */
export interface HistoricalCandle {
  time: Date;
  open: number;
  high: number;
  low: number;
  close: number;
  tickVolume: number;
}

export interface HistoricalCandleSource {
  getHistoricalCandles(symbol: string, timeframe: string, startTime?: Date, limit?: number): Promise<HistoricalCandle[]>;
}
