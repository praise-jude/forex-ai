"""Bearer-token auth -- same "shared secret, checked server-side" posture as the
Next.js app's TRADINGVIEW_WEBHOOK_SECRET (app/api/webhooks/tradingview/route.ts). This
bridge exposes real order-placement endpoints over the public internet (via the
Cloudflare Tunnel in the runbook), so every route depends on this, no exceptions.
"""

import hmac

from fastapi import Header, HTTPException

from config import config


def require_bearer_token(authorization: str | None = Header(default=None)) -> None:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="missing bearer token")
    token = authorization.removeprefix("Bearer ")
    # Constant-time compare -- a plain `!=` here would leak the secret's correct
    # prefix length/content one timing-observable character at a time, the same
    # reason password/token comparisons never use `==` anywhere else in this app.
    if not hmac.compare_digest(token, config.MT5_BRIDGE_SECRET):
        raise HTTPException(status_code=401, detail="invalid bearer token")
