"""Closed-deal history -- backs GET /deals/recent, the bridge side of the plan's
"closed-deal detection gap": MetaTrader5 has no push equivalent of MetaApi's
onDealAdded, so the Next.js side (dealClose.ts) polls this endpoint and diffs against
deal IDs it's already processed (through the same dealDedup mechanism the MetaApi
backend already uses) to get an equivalent, exactly-once "a position just closed" signal.
"""

from datetime import datetime, timedelta, timezone
from typing import Any

import MetaTrader5 as mt5

# DEAL_ENTRY_OUT / DEAL_ENTRY_OUT_BY identify a deal that CLOSES a position (as opposed to
# DEAL_ENTRY_IN, which opens one) -- only these represent "a trade finished," which is the
# only thing the app's risk-state/cooldown/journal logic cares about. Same pair of entry
# types metaApiConnection.ts's onDealAdded accepts, and the same BUY/SELL-only deal-type
# filter (balance/credit/commission deals are never trades).
CLOSING_ENTRIES = {mt5.DEAL_ENTRY_OUT, mt5.DEAL_ENTRY_OUT_BY}
TRADE_DEAL_TYPES = {mt5.DEAL_TYPE_BUY, mt5.DEAL_TYPE_SELL}

# Spelled exactly like MetaApi's MetatraderDeal.reason strings, so the app's existing
# close-reason mapping (stop loss / take profit / manual) works unchanged on this backend.
DEAL_REASON_NAME: dict[int, str] = {
    mt5.DEAL_REASON_CLIENT: "DEAL_REASON_CLIENT",
    mt5.DEAL_REASON_MOBILE: "DEAL_REASON_MOBILE",
    mt5.DEAL_REASON_WEB: "DEAL_REASON_WEB",
    mt5.DEAL_REASON_EXPERT: "DEAL_REASON_EXPERT",
    mt5.DEAL_REASON_SL: "DEAL_REASON_SL",
    mt5.DEAL_REASON_TP: "DEAL_REASON_TP",
    mt5.DEAL_REASON_SO: "DEAL_REASON_SO",
}


def recent_closed_deals(lookback_minutes: int) -> list[dict[str, Any]]:
    date_to = datetime.now(tz=timezone.utc)
    date_from = date_to - timedelta(minutes=lookback_minutes)
    deals = mt5.history_deals_get(date_from, date_to)
    if deals is None:
        return []

    return [
        {
            "dealId": str(deal.ticket),
            "positionId": str(deal.position_id),
            "symbol": deal.symbol,
            "profit": float(deal.profit),
            "time": int(deal.time) * 1000,
            "volume": float(deal.volume),
            "price": float(deal.price),
            "reason": DEAL_REASON_NAME.get(deal.reason, "DEAL_REASON_UNKNOWN"),
        }
        for deal in deals
        if deal.entry in CLOSING_ENTRIES and deal.type in TRADE_DEAL_TYPES
    ]
