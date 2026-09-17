"""Small, pure translation helpers between MT5's raw shapes/enums and this bridge's
Pydantic models -- kept out of main.py so the route handlers stay readable, and out of
mt5_worker.py so that file stays about thread-safety, not domain translation.
"""

from datetime import datetime, timedelta, timezone
from typing import Any

import MetaTrader5 as mt5

# Only the six timeframes lib/market/types.ts's Timeframe union actually has -- an
# unrecognized string is a caller bug, not something to silently coerce.
TIMEFRAME_MAP: dict[str, int] = {
    "5m": mt5.TIMEFRAME_M5,
    "15m": mt5.TIMEFRAME_M15,
    "30m": mt5.TIMEFRAME_M30,
    "1h": mt5.TIMEFRAME_H1,
    "4h": mt5.TIMEFRAME_H4,
    "1d": mt5.TIMEFRAME_D1,
}

# Seconds per bar, for sizing the copy_rates_range search window in fetch_candles_before
# below -- approximate on purpose (weekends/holidays mean real elapsed time per N bars
# varies), only ever used to pick a generous-enough starting window, never to compute a
# final answer directly.
TIMEFRAME_SECONDS: dict[str, int] = {
    "5m": 5 * 60,
    "15m": 15 * 60,
    "30m": 30 * 60,
    "1h": 60 * 60,
    "4h": 4 * 60 * 60,
    "1d": 24 * 60 * 60,
}

TRADE_MODE_NAME: dict[int, str] = {
    mt5.SYMBOL_TRADE_MODE_DISABLED: "SYMBOL_TRADE_MODE_DISABLED",
    mt5.SYMBOL_TRADE_MODE_LONGONLY: "SYMBOL_TRADE_MODE_LONGONLY",
    mt5.SYMBOL_TRADE_MODE_SHORTONLY: "SYMBOL_TRADE_MODE_SHORTONLY",
    mt5.SYMBOL_TRADE_MODE_CLOSEONLY: "SYMBOL_TRADE_MODE_CLOSEONLY",
    mt5.SYMBOL_TRADE_MODE_FULL: "SYMBOL_TRADE_MODE_FULL",
}


def ensure_selected(symbol: str) -> bool:
    """MT5 only reliably returns tick/spec/history data for a symbol once it's been
    added to Market Watch (`symbol_select`) -- a symbol that's never been touched in the
    terminal can return None from symbol_info_tick/symbol_info even though it's a real,
    tradeable symbol. Called before every per-symbol read below, not just order
    placement (mt5_trading.py already does this for orders)."""
    return bool(mt5.symbol_select(symbol, True))


def rate_to_candle_dict(rate: Any) -> dict:
    """`rate` is one row of the numpy structured array copy_rates_* returns -- fields
    are `time` (unix SECONDS), `open`, `high`, `low`, `close`, `tick_volume`. Converts to
    this bridge's unix-MILLISECONDS convention (matching Candle.time in types.ts)."""
    return {
        "time": int(rate["time"]) * 1000,
        "open": float(rate["open"]),
        "high": float(rate["high"]),
        "low": float(rate["low"]),
        "close": float(rate["close"]),
        "tickVolume": int(rate["tick_volume"]),
    }


def fetch_recent_candles(symbol: str, timeframe: str, count: int) -> list[dict]:
    """The most recent `count` closed-or-forming bars, oldest first -- MT5's
    copy_rates_from_pos(..., start_pos=0, ...) already returns exactly this, in
    chronological order."""
    ensure_selected(symbol)
    tf = TIMEFRAME_MAP[timeframe]
    rates = mt5.copy_rates_from_pos(symbol, tf, 0, count)
    if rates is None:
        return []
    return [rate_to_candle_dict(r) for r in rates]


def fetch_candles_before(symbol: str, timeframe: str, before_ms: int, count: int) -> list[dict]:
    """`count` bars whose open time is <= `before_ms`, oldest first -- the
    walking-backward-from-a-cursor semantics higherTimeframeRefresh.ts/seedHistory.ts
    need (mirroring what historyLoader.ts's own paginated fetch already assumes).

    MT5 has no direct "N bars ending at time T" call (copy_rates_from_pos only indexes
    from "now", copy_rates_range needs a date window) -- so this picks a calendar window
    sized generously for `count` bars at this timeframe, widening it (up to a few tries)
    if the market was closed enough during that stretch (weekends, holidays) that fewer
    than `count` bars came back, then takes exactly the last `count` of whatever's <= the
    cursor.
    """
    ensure_selected(symbol)
    tf = TIMEFRAME_MAP[timeframe]
    before = datetime.fromtimestamp(before_ms / 1000, tz=timezone.utc)
    seconds_per_bar = TIMEFRAME_SECONDS[timeframe]

    # 1.5x calendar padding covers a normal 5-day trading week's weekend gap for
    # anything H1 and below; doubles on each retry for coarser timeframes or longer
    # closures (e.g. a holiday) where one pass isn't enough.
    window_multiplier = 1.5
    for _ in range(4):
        window_seconds = seconds_per_bar * count * window_multiplier
        date_from = before - timedelta(seconds=window_seconds)
        rates = mt5.copy_rates_range(symbol, tf, date_from, before)
        if rates is not None and len(rates) >= count:
            trimmed = rates[-count:]
            return [rate_to_candle_dict(r) for r in trimmed]
        window_multiplier *= 2

    # Market genuinely doesn't have `count` bars available before this cursor (e.g. near
    # the start of the symbol's history) -- return whatever real data exists rather than
    # padding with fabricated bars.
    rates = mt5.copy_rates_range(symbol, tf, before - timedelta(seconds=seconds_per_bar * count * window_multiplier), before)
    if rates is None:
        return []
    return [rate_to_candle_dict(r) for r in rates]


def symbol_trade_mode_name(trade_mode: int) -> str:
    return TRADE_MODE_NAME.get(trade_mode, "SYMBOL_TRADE_MODE_DISABLED")


def position_to_dict(position: Any) -> dict:
    is_buy = position.type == mt5.POSITION_TYPE_BUY
    return {
        "id": str(position.ticket),
        "symbol": position.symbol,
        "direction": "long" if is_buy else "short",
        "lots": float(position.volume),
        "openPrice": float(position.price_open),
        "currentPrice": float(position.price_current),
        "stopLoss": float(position.sl) if position.sl else None,
        "takeProfit": float(position.tp) if position.tp else None,
        "profit": float(position.profit),
        "clientId": position.comment or None,
    }
