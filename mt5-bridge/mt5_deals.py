"""Closed-deal history -- backs GET /deals/recent, the bridge side of the plan's
"closed-deal detection gap": MetaTrader5 has no push equivalent of MetaApi's
onDealAdded, so the Next.js side (dealClose.ts) polls this endpoint and diffs against
deal IDs it's already processed (through the same dealDedup mechanism the MetaApi
backend already uses) to get an equivalent, exactly-once "a position just closed" signal.
"""

from datetime import datetime, timedelta, timezone
from typing import Any

import MetaTrader5 as mt5

# DEAL_ENTRY_OUT identifies a deal that CLOSES a position (as opposed to DEAL_ENTRY_IN,
# which opens one) -- only these represent "a trade finished," which is the only thing
# dealClose.ts's risk-state/cooldown/journal logic cares about.
DEAL_ENTRY_OUT = mt5.DEAL_ENTRY_OUT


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
        }
        for deal in deals
        if deal.entry == DEAL_ENTRY_OUT
    ]
