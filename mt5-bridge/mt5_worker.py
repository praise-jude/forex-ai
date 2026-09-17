"""Serializes every call into the MetaTrader5 package through one dedicated thread.

The `MetaTrader5` package talks to the terminal over local IPC and is not documented as
safe for concurrent calls from multiple threads. FastAPI's default behavior would run
each request's `def` (sync) path operation in its own threadpool thread, which would let
e.g. a price poll and an order placement hit `mt5.*` at the same time. Rather than
discover that race condition after it corrupts a real order, every actual MT5 call in
this bridge goes through `submit()` below, which queues it onto one worker thread that
processes tasks strictly one at a time.

This module also owns the terminal connection's lifecycle: login on start, and a
background health-check loop that re-attempts `mt5.initialize()` if the terminal drops --
the bridge-side counterpart to the Next.js app's own connectionWatchdog.ts/forceReconnect,
exposed here as `reconnect()` for the bridge's POST /reconnect route to call explicitly.
"""

import logging
import queue
import threading
import time
from concurrent.futures import Future
from typing import Any, Callable

import MetaTrader5 as mt5

from config import config

logger = logging.getLogger("mt5_worker")

# How often the health-check loop checks the terminal is still connected to the broker
# when nothing else is calling in -- independent of request traffic, so a connection
# that silently drops overnight with zero incoming requests still gets noticed and
# retried instead of sitting broken until the next poll from Next.js happens to fail.
HEALTH_CHECK_INTERVAL_SECONDS = 15


class _Task:
    __slots__ = ("fn", "args", "kwargs", "future")

    def __init__(self, fn: Callable[..., Any], args: tuple, kwargs: dict, future: Future):
        self.fn = fn
        self.args = args
        self.kwargs = kwargs
        self.future = future


class Mt5Worker:
    def __init__(self) -> None:
        self._queue: "queue.Queue[_Task | None]" = queue.Queue()
        self._thread: threading.Thread | None = None
        self._connected = False
        self._last_error: str | None = None
        self._stop_event = threading.Event()

    def start(self) -> None:
        if self._thread is not None:
            return
        self._thread = threading.Thread(target=self._run, name="mt5-worker", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop_event.set()
        self._queue.put(None)  # wakes the loop so it can observe the stop event promptly
        if self._thread is not None:
            self._thread.join(timeout=10)

    def submit(self, fn: Callable[..., Any], *args: Any, **kwargs: Any) -> Any:
        """Queues `fn` to run on the worker thread and blocks until it completes.
        Re-raises whatever `fn` raised, so callers use ordinary try/except."""
        future: Future = Future()
        self._queue.put(_Task(fn, args, kwargs, future))
        return future.result()

    def is_connected(self) -> bool:
        return self._connected

    def last_error(self) -> str | None:
        return self._last_error

    def reconnect(self) -> bool:
        """Synchronous, callable from the worker thread itself (health loop) or via
        submit() from a request handler (the POST /reconnect route) -- either way it
        always runs ON the worker thread since it touches mt5.* directly."""
        return self._login()

    # --- internals, only ever called from the worker thread itself ---

    def _login(self) -> bool:
        kwargs: dict[str, Any] = {
            "login": config.MT5_LOGIN,
            "password": config.MT5_PASSWORD,
            "server": config.MT5_SERVER,
        }
        if config.MT5_TERMINAL_PATH:
            kwargs["path"] = config.MT5_TERMINAL_PATH

        ok = mt5.initialize(**kwargs)
        if not ok:
            code, message = mt5.last_error()
            self._connected = False
            self._last_error = f"mt5.initialize failed ({code}): {message}"
            logger.error(self._last_error)
            return False

        account_info = mt5.account_info()
        terminal_info = mt5.terminal_info()
        if account_info is None or terminal_info is None or not terminal_info.connected:
            code, message = mt5.last_error()
            self._connected = False
            self._last_error = f"logged in but not connected to broker ({code}): {message}"
            logger.error(self._last_error)
            return False

        self._connected = True
        self._last_error = None
        logger.info("MT5 login succeeded (login=%s server=%s)", config.MT5_LOGIN, config.MT5_SERVER)
        return True

    def _health_check(self) -> None:
        if not self._connected:
            self._login()
            return
        terminal_info = mt5.terminal_info()
        if terminal_info is None or not terminal_info.connected:
            logger.warning("MT5 health check found the terminal disconnected -- reconnecting")
            self._connected = False
            self._login()

    def _run(self) -> None:
        self._login()
        last_health_check = time.monotonic()

        while not self._stop_event.is_set():
            timeout = max(0.0, HEALTH_CHECK_INTERVAL_SECONDS - (time.monotonic() - last_health_check))
            try:
                task = self._queue.get(timeout=timeout)
            except queue.Empty:
                task = None

            if task is None:
                if self._stop_event.is_set():
                    break
                self._health_check()
                last_health_check = time.monotonic()
                continue

            try:
                result = task.fn(*task.args, **task.kwargs)
                task.future.set_result(result)
            except Exception as exc:  # noqa: BLE001 -- deliberately broad: whatever fn
                # raised must reach the waiting caller via the Future, not crash this
                # shared worker thread and silently stop processing every future task.
                task.future.set_exception(exc)

        mt5.shutdown()


worker = Mt5Worker()
