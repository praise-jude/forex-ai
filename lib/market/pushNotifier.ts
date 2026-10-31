import { Expo } from "expo-server-sdk";
import type { ExpoPushMessage } from "expo-server-sdk";
import { DEFAULT_NOTIFICATION_PREFS, type NotificationCategory, type PushDevice } from "./types";
import { deviceStore } from "./deviceStore";
import { forwardToAllConfiguredWebhooks } from "./webhookNotifier";

// Which NotificationPrefs boolean gates each category -- kept as one table so adding a
// category later is a one-line change here, not a scattered set of if/else checks.
const PREF_KEY_FOR_CATEGORY: Record<NotificationCategory, keyof PushDevice["notificationPrefs"]> = {
  buy_signal: "buySignals",
  sell_signal: "sellSignals",
  trade_opened: "tradeExecution",
  trade_closed: "tpSl",
  order_rejected: "tradeExecution",
  risk_alert: "riskAlerts",
  connection_alert: "connectionAlerts",
  weekly_digest: "weeklyDigest",
  daily_digest: "dailyDigest",
  engine_mode_reset: "engineModeAlerts",
  signal_blocked: "autopilotBlocked",
  session_alert: "sessionAlerts",
  calibration_update: "calibrationUpdates",
  engine_health: "engineHealthAlerts",
  manual_idea: "manualIdeas",
  // Profit alerts / auto-close results ride the TP/SL switch -- same kind of news.
  profit_alert: "tpSl",
  news_alert: "newsAlerts",
};

let cachedClient: Expo | null = null;

/** Lazily constructed so a missing EXPO_ACCESS_TOKEN doesn't crash module load -- push
 * just silently no-ops (with a log) until it's configured, same "off by default until
 * configured" pattern as the TradingView webhook and the kill switch. */
function client(): Expo {
  if (!cachedClient) cachedClient = new Expo({ accessToken: process.env.EXPO_ACCESS_TOKEN });
  return cachedClient;
}

export interface NotificationPayload {
  category: NotificationCategory;
  title: string;
  body: string;
  /** Extra structured data delivered alongside the notification (e.g. signal id, pair) --
   * read by the mobile app's notification-tap handler to deep-link into the right screen. */
  data?: Record<string, unknown>;
  /** Only buy_signal/sell_signal are gated by a device's minConfidence; omit for others. */
  confidence?: number;
  /** A sound bundled into the mobile app (e.g. "manual_idea.wav"); defaults to "default". */
  sound?: string;
  /** Android notification channel the mobile app created for this sound; Android plays the
   * CHANNEL's sound, so a custom sound needs its own channel. Omit for the default one. */
  channelId?: string;
}

function eligibleDevices(payload: NotificationPayload): PushDevice[] {
  const prefKey = PREF_KEY_FOR_CATEGORY[payload.category];
  return deviceStore.all().filter((device) => {
    // Falls back to the default when a device's stored prefs blob predates this
    // category (jsonb, so an old row simply doesn't have the key yet) -- an explicit
    // `false` the operator actually set is still respected, only a genuinely-missing
    // key falls through to the default, same "new category defaults apply until
    // overridden" posture as a freshly registered device gets via DEFAULT_NOTIFICATION_
    // PREFS in deviceStore.ts's own registration path.
    const enabled = device.notificationPrefs[prefKey] ?? DEFAULT_NOTIFICATION_PREFS[prefKey];
    if (!enabled) return false;
    if (payload.confidence !== undefined && payload.confidence < device.notificationPrefs.minConfidence) return false;
    return true;
  });
}

/**
 * Sends a push notification to every registered device whose prefs allow this category
 * (and, for signal categories, whose minConfidence is met). Best-effort: errors are
 * logged, never thrown -- a push failure must never take down the signal engine or
 * execution path that triggered it. Invalid tokens (DeviceNotRegistered) are pruned from
 * deviceStore so a stale/uninstalled device stops being retried on every future signal.
 *
 * Also the ONE place every notification reaches the configured Telegram/Discord
 * webhook(s), via forwardToAllConfiguredWebhooks -- see that function's own doc comment
 * for the real gap this closes (2026-09-11): only 4 of this function's ~35 call sites
 * had ever separately remembered to also call the webhook notifier directly. Fired
 * independent of the push logic below (its own early returns -- no eligible device, an
 * invalid token, Expo itself failing -- must never also silently skip the webhook), and
 * never awaited into it, so a slow/failing webhook can't delay a push send or vice versa.
 */
export async function sendNotification(payload: NotificationPayload): Promise<void> {
  void forwardToAllConfiguredWebhooks(payload).catch((error: unknown) => {
    console.error(`[webhook] forwarding ${payload.category} failed:`, error);
  });

  const devices = eligibleDevices(payload);
  if (devices.length === 0) return;

  const validDevices = devices.filter((d) => Expo.isExpoPushToken(d.pushToken));
  if (validDevices.length === 0) return;

  const messages: ExpoPushMessage[] = validDevices.map((device) => ({
    to: device.pushToken,
    title: payload.title,
    body: payload.body,
    data: { category: payload.category, ...payload.data },
    sound: payload.sound ?? "default",
    // Always name a channel: without one, Expo/FCM file the push under a generic
    // "fallback" channel (seen 2026-10-31 on the operator's Xiaomi -- every alert landed
    // in fcm_fallback_notification_channel), skipping the app's own "default" (JUDE AI)
    // channel and its sound/priority. forex-ai-mobile creates "default" and "manual-ideas".
    channelId: payload.channelId ?? "default",
    priority: "high",
  }));

  const expo = client();
  const chunks = expo.chunkPushNotifications(messages);

  for (const chunk of chunks) {
    try {
      const tickets = await expo.sendPushNotificationsAsync(chunk);
      tickets.forEach((ticket, i) => {
        if (ticket.status !== "error") return;
        const message = chunk[i];
        const token = Array.isArray(message.to) ? message.to[0] : message.to;
        if (ticket.details?.error === "DeviceNotRegistered") {
          if (token) deviceStore.removeByToken(token);
          return;
        }
        // Any other rejection (e.g. missing FCM credentials, a bad channel) used to vanish
        // silently -- the operator only learned "notifications never arrive" (2026-10-31).
        console.error(`[push] ${payload.category} rejected by Expo (${ticket.details?.error ?? "unknown"}): ${ticket.message}`);
      });
    } catch (error) {
      console.error(`[push] failed to send ${payload.category} notification:`, error);
    }
  }
}

/**
 * "Send test notification" (forex-ai-mobile Settings): pushes one message to a single
 * registered device on the manual-ideas channel with its ringtone, then reads Expo's
 * delivery receipt, so the operator sees the REAL outcome -- delivered, or the exact
 * reason Expo/FCM refused -- instead of guessing why alerts never arrive.
 */
export async function sendTestPush(deviceId: string): Promise<{ ok: boolean; stage: string; detail: string }> {
  const result = await sendTestPushInner(deviceId);
  // Logged so the outcome is visible server-side even when the phone's screen isn't.
  console.log(`[push] test for device ${deviceId.slice(0, 8)}: ${result.ok ? "OK" : "FAILED"} at ${result.stage} -- ${result.detail}`);
  return result;
}

async function sendTestPushInner(deviceId: string): Promise<{ ok: boolean; stage: string; detail: string }> {
  const device = deviceStore.all().find((d) => d.deviceId === deviceId);
  if (!device) return { ok: false, stage: "device", detail: "This phone isn't registered with the server yet -- reopen the app and allow notifications." };
  if (!Expo.isExpoPushToken(device.pushToken)) return { ok: false, stage: "device", detail: "This phone's push token is invalid -- reinstall or reopen the app." };
  const expo = client();
  try {
    const [ticket] = await expo.sendPushNotificationsAsync([
      {
        to: device.pushToken,
        title: "✋ Jude, place a trade: TEST",
        body: "This is a test. If you heard the chime and \"Jude, place a trade!\", manual-idea alerts work.",
        data: { type: "test" },
        sound: "manual_idea.wav",
        channelId: "manual-ideas",
        priority: "high",
      },
    ]);
    if (ticket.status === "error") return { ok: false, stage: "send", detail: `${ticket.details?.error ?? "error"}: ${ticket.message}` };
    // Expo hands the message to Google/Apple asynchronously; give it a moment, then read the receipt.
    await new Promise((resolve) => setTimeout(resolve, 4000));
    const receipts = await expo.getPushNotificationReceiptsAsync([ticket.id]);
    const receipt = receipts[ticket.id];
    if (!receipt) return { ok: true, stage: "queued", detail: "Sent to Expo; no delivery receipt yet (that's normal for a few seconds)." };
    if (receipt.status === "error") return { ok: false, stage: "deliver", detail: `${receipt.details?.error ?? "error"}: ${receipt.message}` };
    return { ok: true, stage: "delivered", detail: "Delivered to Google/Apple for this phone." };
  } catch (error) {
    return { ok: false, stage: "send", detail: error instanceof Error ? error.message : String(error) };
  }
}
