"""Environment-driven configuration -- mirrors the forex-ai Next.js app's own posture
(see its .env.local / lib/market/metaApiConnection.ts's ACCOUNT_ENV_VARS): every secret
and account-specific value comes from an env var, never hardcoded, so the same code runs
unmodified for the demo terminal instance and the (separate) live one -- see the plan's
"never share one terminal instance between demo and live" requirement.
"""

import os


def _required(name: str) -> str:
    value = os.environ.get(name)
    if not value:
        raise RuntimeError(f"Missing required environment variable: {name}")
    return value


class Config:
    # MT5 terminal login -- same three values you'd type into the terminal's login
    # dialog by hand. MT5_TERMINAL_PATH is optional: only needed when more than one
    # terminal installation exists on this machine (e.g. a separate portable install
    # for demo vs. live, per the plan's "never share one terminal instance" rule) and
    # you need to point this specific bridge process at a specific one.
    MT5_LOGIN: int
    MT5_PASSWORD: str
    MT5_SERVER: str
    MT5_TERMINAL_PATH: str | None

    # Bearer token the Next.js app must present on every request (see auth.py) --
    # same "shared secret, checked server-side" posture as the app's own
    # TRADINGVIEW_WEBHOOK_SECRET.
    MT5_BRIDGE_SECRET: str

    # Which local port this bridge listens on -- distinct per instance (demo vs. live)
    # when both run on the same VPS.
    PORT: int

    def __init__(self) -> None:
        self.MT5_LOGIN = int(_required("MT5_LOGIN"))
        self.MT5_PASSWORD = _required("MT5_PASSWORD")
        self.MT5_SERVER = _required("MT5_SERVER")
        self.MT5_TERMINAL_PATH = os.environ.get("MT5_TERMINAL_PATH") or None
        self.MT5_BRIDGE_SECRET = _required("MT5_BRIDGE_SECRET")
        self.PORT = int(os.environ.get("PORT", "8000"))


# Loaded once at process start -- a bad/missing env var should fail immediately and
# loudly (a crash-on-boot), not surface later as a mysterious 500 on the first real
# request.
config = Config()
