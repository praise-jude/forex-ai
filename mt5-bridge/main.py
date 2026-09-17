"""FastAPI app -- the HTTP surface the Next.js app's mt5Bridge backend
(lib/market/backends/mt5Bridge/bridgeClient.ts, added in a later phase) talks to.

Every route below does the same two things: validate/auth, then `worker.submit(...)` the
actual MT5 call so it runs on the single serialized worker thread (see mt5_worker.py's
own doc comment for why). No route ever calls `mt5.*` directly.
"""

import logging

from fastapi import Depends, FastAPI, HTTPException, Query

from auth import require_bearer_token
from config import config
from mt5_deals import recent_closed_deals
from mt5_helpers import (
    ensure_selected,
    fetch_candles_before,
    fetch_recent_candles,
    symbol_trade_mode_name,
)
from mt5_trading import (
    calculate_order_margin,
    close_all_positions,
    close_position,
    get_positions,
    modify_position,
    place_market_order,
)
from mt5_worker import worker
from models import (
    AccountInfo,
    CalculateMarginRequest,
    CalculateMarginResponse,
    Candle,
    CloseAllResponse,
    ClosedDeal,
    ClosePositionResponse,
    ClosePositionPartiallyRequest,
    HealthResponse,
    ModifyPositionRequest,
    ModifyPositionResponse,
    PlaceMarketOrderRequest,
    PlaceMarketOrderResponse,
    Position,
    PriceTick,
    SymbolSpec,
    SymbolTradingInfo,
)

import MetaTrader5 as mt5

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")

app = FastAPI(title="forex-ai MT5 bridge")


@app.on_event("startup")
def _startup() -> None:
    worker.start()


@app.on_event("shutdown")
def _shutdown() -> None:
    worker.stop()


@app.get("/health", response_model=HealthResponse)
def health() -> HealthResponse:
    # Deliberately NOT behind require_bearer_token -- a health probe (e.g. a VPS
    # monitoring script, or a human curling it during setup) shouldn't need the trading
    # secret just to see connected/disconnected. It reveals no trading data.
    return HealthResponse(
        connected=worker.is_connected(),
        login=config.MT5_LOGIN,
        server=config.MT5_SERVER,
        lastError=worker.last_error(),
    )


@app.post("/reconnect", dependencies=[Depends(require_bearer_token)])
def reconnect() -> dict:
    ok = worker.submit(worker.reconnect)
    if not ok:
        raise HTTPException(status_code=503, detail=worker.last_error() or "reconnect failed")
    return {"success": True}


def _require_connected() -> None:
    if not worker.is_connected():
        raise HTTPException(status_code=503, detail=worker.last_error() or "not connected to broker")


@app.get("/account", response_model=AccountInfo, dependencies=[Depends(require_bearer_token)])
def account() -> AccountInfo:
    _require_connected()
    info = worker.submit(mt5.account_info)
    if info is None:
        raise HTTPException(status_code=503, detail="account_info unavailable")
    return AccountInfo(balance=info.balance, equity=info.equity, freeMargin=info.margin_free, margin=info.margin, tradeAllowed=info.trade_allowed)


@app.get("/positions", response_model=list[Position], dependencies=[Depends(require_bearer_token)])
def positions() -> list[Position]:
    _require_connected()
    return [Position(**p) for p in worker.submit(get_positions)]


@app.get("/symbols/{symbol}/spec", response_model=SymbolSpec, dependencies=[Depends(require_bearer_token)])
def symbol_spec(symbol: str) -> SymbolSpec:
    _require_connected()
    worker.submit(ensure_selected, symbol)
    info = worker.submit(mt5.symbol_info, symbol)
    if info is None:
        raise HTTPException(status_code=404, detail=f"symbol {symbol} not found")
    return SymbolSpec(contractSize=info.trade_contract_size, volumeStep=info.volume_step, volumeMin=info.volume_min, volumeMax=info.volume_max, point=info.point)


@app.get("/symbols/{symbol}/trading-info", response_model=SymbolTradingInfo, dependencies=[Depends(require_bearer_token)])
def symbol_trading_info(symbol: str) -> SymbolTradingInfo:
    _require_connected()
    worker.submit(ensure_selected, symbol)
    info = worker.submit(mt5.symbol_info, symbol)
    if info is None:
        raise HTTPException(status_code=404, detail=f"symbol {symbol} not found")
    return SymbolTradingInfo(tradeMode=symbol_trade_mode_name(info.trade_mode), stopsLevel=info.trade_stops_level)


@app.get("/prices", response_model=list[PriceTick], dependencies=[Depends(require_bearer_token)])
def prices(symbols: str = Query(..., description="comma-separated broker symbol names")) -> list[PriceTick]:
    _require_connected()
    result: list[PriceTick] = []
    for symbol in symbols.split(","):
        symbol = symbol.strip()
        if not symbol:
            continue
        worker.submit(ensure_selected, symbol)
        tick = worker.submit(mt5.symbol_info_tick, symbol)
        if tick is None:
            continue
        result.append(PriceTick(symbol=symbol, bid=tick.bid, ask=tick.ask, time=int(tick.time) * 1000))
    return result


@app.get("/candles", response_model=list[Candle], dependencies=[Depends(require_bearer_token)])
def candles(
    symbol: str,
    timeframe: str,
    count: int = Query(..., gt=0, le=5000),
    before: int | None = Query(default=None, description="unix ms cursor -- fetch `count` bars at/before this time"),
) -> list[Candle]:
    _require_connected()
    if timeframe not in ("5m", "15m", "30m", "1h", "4h", "1d"):
        raise HTTPException(status_code=400, detail=f"unrecognized timeframe {timeframe}")

    if before is None:
        raw = worker.submit(fetch_recent_candles, symbol, timeframe, count)
    else:
        raw = worker.submit(fetch_candles_before, symbol, timeframe, before, count)
    return [Candle(**c) for c in raw]


@app.get("/deals/recent", response_model=list[ClosedDeal], dependencies=[Depends(require_bearer_token)])
def deals_recent(lookback_minutes: int = Query(default=60, gt=0, le=1440)) -> list[ClosedDeal]:
    _require_connected()
    return [ClosedDeal(**d) for d in worker.submit(recent_closed_deals, lookback_minutes)]


@app.post("/orders/market", response_model=PlaceMarketOrderResponse, dependencies=[Depends(require_bearer_token)])
def orders_market(body: PlaceMarketOrderRequest) -> PlaceMarketOrderResponse:
    _require_connected()
    result = worker.submit(place_market_order, body.symbol, body.direction, body.lots, body.stopLoss, body.takeProfit, body.magic, body.comment)
    return PlaceMarketOrderResponse(**result)


@app.post("/orders/margin", response_model=CalculateMarginResponse, dependencies=[Depends(require_bearer_token)])
def orders_margin(body: CalculateMarginRequest) -> CalculateMarginResponse:
    _require_connected()
    result = worker.submit(calculate_order_margin, body.symbol, body.direction, body.lots, body.openPrice)
    return CalculateMarginResponse(**result)


@app.post("/positions/{ticket}/modify", response_model=ModifyPositionResponse, dependencies=[Depends(require_bearer_token)])
def positions_modify(ticket: int, body: ModifyPositionRequest) -> ModifyPositionResponse:
    _require_connected()
    result = worker.submit(modify_position, ticket, body.stopLoss, body.takeProfit)
    return ModifyPositionResponse(**result)


@app.post("/positions/{ticket}/close", response_model=ClosePositionResponse, dependencies=[Depends(require_bearer_token)])
def positions_close(ticket: int) -> ClosePositionResponse:
    _require_connected()
    result = worker.submit(close_position, ticket)
    return ClosePositionResponse(**result)


@app.post("/positions/{ticket}/close-partial", response_model=ClosePositionResponse, dependencies=[Depends(require_bearer_token)])
def positions_close_partial(ticket: int, body: ClosePositionPartiallyRequest) -> ClosePositionResponse:
    _require_connected()
    result = worker.submit(close_position, ticket, body.volume)
    return ClosePositionResponse(**result)


@app.post("/positions/close-all", response_model=CloseAllResponse, dependencies=[Depends(require_bearer_token)])
def positions_close_all() -> CloseAllResponse:
    _require_connected()
    result = worker.submit(close_all_positions)
    return CloseAllResponse(**result)
