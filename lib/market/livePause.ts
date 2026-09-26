/**
 * Operator-controlled "the live MetaApi account is intentionally stopped" switch
 * (LIVE_ACCOUNT_PAUSED=true in the environment). Added 2026-09-25 after the operator
 * undeployed the Deriv live account in MetaApi to save cost: without this, the app read
 * a deliberately-stopped account as a fault -- connectionWatchdog.ts escalated to
 * restarting the whole process every few minutes, forever, plus a stream of
 * disconnect/reconnect alerts.
 *
 * IMPORTANT consequence, not hidden: the live account is this app's market-data source
 * (candles and signals stream through it; the demo account only carries quotes -- see
 * metaApiConnection.ts's liveSubscriptionsForPair), so while paused there are no new
 * candles and no new signals, and therefore no auto-execution on ANY account. Pausing
 * stops the restart loop and the alert noise; it does not make the engine run without
 * its data feed. Unset the variable (and redeploy the MetaApi account) to resume.
 */
export function isLiveAccountPaused(): boolean {
  return process.env.LIVE_ACCOUNT_PAUSED === "true";
}

/**
 * Which account supplies the app's MARKET DATA (candles, prices, the signal engine, the
 * candle REST refreshers) -- normally "live" (see metaApiConnection.ts: the live account
 * is the streaming data source, the demo only carries quotes). While the live account is
 * paused, the DEMO account takes that role instead, so "Live" can honestly mean the real
 * account (shown as paused/not connected) while "Demo" is the working paper account with
 * its own Demo mode -- instead of the demo being wired into the "live" slot and
 * mislabelled (operator complaint, 2026-09-26). Execution is unaffected: which account a
 * trade goes to is still decided by engine mode alone.
 */
export function dataAccountKey(): "live" | "demo" {
  return isLiveAccountPaused() ? "demo" : "live";
}
