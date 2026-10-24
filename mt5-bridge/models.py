"""Pydantic response/request shapes -- deliberately mirror lib/market/types.ts's
AccountInfo / OpenPosition / SymbolSpec / Candle field-for-field, so the Next.js
bridgeClient.ts can deserialize these with (near) zero translation and the two schemas
can't silently drift apart over time.
"""

from typing import Literal

from pydantic import BaseModel

Direction = Literal["long", "short"]


class HealthResponse(BaseModel):
    connected: bool
    login: int
    server: str
    lastError: str | None = None


class AccountInfo(BaseModel):
    balance: float
    equity: float
    freeMargin: float
    margin: float
    tradeAllowed: bool


class SymbolSpec(BaseModel):
    contractSize: float
    volumeStep: float
    volumeMin: float
    volumeMax: float
    point: float


class SymbolTradingInfo(BaseModel):
    tradeMode: str
    stopsLevel: int


class Position(BaseModel):
    id: str  # broker ticket, as a string -- matches OpenPosition.id's type in types.ts
    symbol: str
    direction: Direction
    lots: float
    openPrice: float
    currentPrice: float
    stopLoss: float | None = None
    takeProfit: float | None = None
    profit: float
    clientId: str | None = None  # the order comment, when this app set one on open


class Candle(BaseModel):
    time: int  # unix ms, candle OPEN time -- MT5 reports unix seconds, converted before returning
    open: float
    high: float
    low: float
    close: float
    tickVolume: int


class PriceTick(BaseModel):
    symbol: str
    bid: float
    ask: float
    time: int  # unix ms


class PlaceMarketOrderRequest(BaseModel):
    symbol: str
    direction: Direction
    lots: float
    stopLoss: float
    takeProfit: float
    magic: int = 0
    comment: str = ""


class PlaceMarketOrderResponse(BaseModel):
    success: bool
    filledEntry: float | None = None
    brokerPositionId: str | None = None
    brokerOrderId: str | None = None
    numericCode: int | None = None
    message: str | None = None


class CalculateMarginRequest(BaseModel):
    symbol: str
    direction: Direction
    lots: float
    openPrice: float


class CalculateMarginResponse(BaseModel):
    success: bool
    requiredMargin: float | None = None
    message: str | None = None


class ModifyPositionRequest(BaseModel):
    stopLoss: float | None = None
    takeProfit: float | None = None


class ModifyPositionResponse(BaseModel):
    success: bool
    message: str | None = None


class ClosePositionResponse(BaseModel):
    success: bool
    message: str | None = None


class ClosePositionPartiallyRequest(BaseModel):
    volume: float


class CloseAllResponse(BaseModel):
    closed: list[str]
    failed: list[dict[str, str]]


class ClosedDeal(BaseModel):
    """One closing deal from history_deals_get, for the Next.js-side deal poller
    (dealClose.ts, per the plan's "closed-deal detection gap" note) to diff against
    what it's already processed and feed into the same dedup/journal/risk-state path
    the MetaApi backend's onDealAdded push currently feeds."""

    dealId: str
    positionId: str
    symbol: str
    profit: float
    time: int  # unix ms
    volume: float
    price: float
    reason: str  # MetaApi-style DEAL_REASON_* name, e.g. "DEAL_REASON_SL"
