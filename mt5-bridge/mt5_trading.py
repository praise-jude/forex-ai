"""Order placement/modify/close -- the operations that move real money, kept in their
own file so they're easy to read and test in isolation from routing/auth/threading
concerns. Every function here runs ON the mt5_worker thread (called via worker.submit()
from main.py) -- never call these directly from a request handler.
"""

import logging
from typing import Any

import MetaTrader5 as mt5

from mt5_helpers import position_to_dict

logger = logging.getLogger("mt5_trading")

# order_send's own retcode for "request completed, done" -- the ONLY value that means
# "this order/modify/close genuinely happened." Mirrors metaApiConnection.ts's own
# TRADE_SUCCESS_CODES posture: MT5 returns plenty of ostensibly-successful-sounding
# codes (10008 placed, 10009 done, 10010 done partial) that this bridge does NOT treat
# as full success for a market order specifically, since placeMarketOrder's contract is
# "filled now, at a known price" -- a partial fill or a pending placement is not that.
TRADE_RETCODE_DONE = mt5.TRADE_RETCODE_DONE

# Allowed slippage in points on a market order -- generous enough that a genuinely
# fast-moving market doesn't reject the fill outright (this app's own risk model already
# expects some fill-price drift, see fill_price_always_zero_drift.md in project memory),
# but not so wide it accepts an absurd price. A documented starting point to tune, same
# posture as every other risk-tolerance constant in this codebase.
DEVIATION_POINTS = 20


def _filling_mode_for(symbol: str) -> int:
    """Not every symbol/broker supports every order-filling mode -- ORDER_FILLING_IOC
    is broadly supported on Deriv's MT5 servers, with FOK as the fallback order_send
    itself will reject cleanly (a wrong filling mode fails fast with a clear retcode,
    it never silently mis-fills)."""
    info = mt5.symbol_info(symbol)
    if info is not None and info.filling_mode & mt5.SYMBOL_FILLING_FOK and not (info.filling_mode & mt5.SYMBOL_FILLING_IOC):
        return mt5.ORDER_FILLING_FOK
    return mt5.ORDER_FILLING_IOC


def place_market_order(
    symbol: str, direction: str, lots: float, stop_loss: float, take_profit: float, magic: int, comment: str
) -> dict:
    if not mt5.symbol_select(symbol, True):
        return {"success": False, "message": f"symbol {symbol} not available/selectable"}

    tick = mt5.symbol_info_tick(symbol)
    if tick is None:
        return {"success": False, "message": f"no current tick for {symbol}"}

    is_buy = direction == "long"
    order_type = mt5.ORDER_TYPE_BUY if is_buy else mt5.ORDER_TYPE_SELL
    price = tick.ask if is_buy else tick.bid

    request = {
        "action": mt5.TRADE_ACTION_DEAL,
        "symbol": symbol,
        "volume": lots,
        "type": order_type,
        "price": price,
        "sl": stop_loss,
        "tp": take_profit,
        "deviation": DEVIATION_POINTS,
        "magic": magic,
        "comment": comment,
        "type_time": mt5.ORDER_TIME_GTC,
        "type_filling": _filling_mode_for(symbol),
    }

    result = mt5.order_send(request)
    if result is None:
        code, message = mt5.last_error()
        return {"success": False, "message": f"order_send returned None ({code}): {message}"}

    if result.retcode != TRADE_RETCODE_DONE:
        return {"success": False, "numericCode": int(result.retcode), "message": result.comment or "order not filled"}

    return {
        "success": True,
        "filledEntry": float(result.price),
        "brokerPositionId": str(result.order),
        "brokerOrderId": str(result.order),
    }


def calculate_order_margin(symbol: str, direction: str, lots: float, open_price: float) -> dict:
    if not mt5.symbol_select(symbol, True):
        return {"success": False, "message": f"symbol {symbol} not available/selectable"}
    order_type = mt5.ORDER_TYPE_BUY if direction == "long" else mt5.ORDER_TYPE_SELL
    margin = mt5.order_calc_margin(order_type, symbol, lots, open_price)
    if margin is None:
        code, message = mt5.last_error()
        return {"success": False, "message": f"order_calc_margin failed ({code}): {message}"}
    return {"success": True, "requiredMargin": float(margin)}


def modify_position(ticket: int, stop_loss: float | None, take_profit: float | None) -> dict:
    position = _find_position(ticket)
    if position is None:
        return {"success": False, "message": f"position {ticket} not found"}

    request = {
        "action": mt5.TRADE_ACTION_SLTP,
        "position": ticket,
        "symbol": position.symbol,
        "sl": stop_loss if stop_loss is not None else (position.sl or 0.0),
        "tp": take_profit if take_profit is not None else (position.tp or 0.0),
    }
    result = mt5.order_send(request)
    if result is None:
        code, message = mt5.last_error()
        return {"success": False, "message": f"order_send returned None ({code}): {message}"}
    if result.retcode != TRADE_RETCODE_DONE:
        return {"success": False, "message": result.comment or "modify not accepted"}
    return {"success": True}


def close_position(ticket: int, volume: float | None = None) -> dict:
    position = _find_position(ticket)
    if position is None:
        return {"success": False, "message": f"position {ticket} not found"}

    tick = mt5.symbol_info_tick(position.symbol)
    if tick is None:
        return {"success": False, "message": f"no current tick for {position.symbol}"}

    is_buy = position.type == mt5.POSITION_TYPE_BUY
    close_type = mt5.ORDER_TYPE_SELL if is_buy else mt5.ORDER_TYPE_BUY
    close_price = tick.bid if is_buy else tick.ask
    close_volume = volume if volume is not None else position.volume

    request = {
        "action": mt5.TRADE_ACTION_DEAL,
        "symbol": position.symbol,
        "volume": close_volume,
        "type": close_type,
        "position": ticket,
        "price": close_price,
        "deviation": DEVIATION_POINTS,
        "type_time": mt5.ORDER_TIME_GTC,
        "type_filling": _filling_mode_for(position.symbol),
    }
    result = mt5.order_send(request)
    if result is None:
        code, message = mt5.last_error()
        return {"success": False, "message": f"order_send returned None ({code}): {message}"}
    if result.retcode != TRADE_RETCODE_DONE:
        return {"success": False, "message": result.comment or "close not accepted"}
    return {"success": True}


def close_all_positions() -> dict:
    positions = mt5.positions_get()
    closed: list[str] = []
    failed: list[dict] = []
    for position in positions or []:
        outcome = close_position(position.ticket)
        if outcome["success"]:
            closed.append(str(position.ticket))
        else:
            failed.append({"id": str(position.ticket), "reason": outcome.get("message", "unknown")})
    return {"closed": closed, "failed": failed}


def get_positions() -> list[dict]:
    positions = mt5.positions_get()
    return [position_to_dict(p) for p in positions or []]


def _find_position(ticket: int) -> Any | None:
    positions = mt5.positions_get(ticket=ticket)
    if not positions:
        return None
    return positions[0]
