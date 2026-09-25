import { getConnectionStatus, isAccountConfigured } from "@/lib/market/metaApiConnection";
import { isLiveAccountPaused } from "@/lib/market/livePause";
import { deviceStore } from "@/lib/market/deviceStore";
import { currencyStrengthStatus } from "@/lib/market/currencyStrength";
import { newsFilterStatus, historicalNewsFilterStatus } from "@/lib/market/newsFilter";

export const runtime = "nodejs";

/**
 * A quick "is everything wired up" snapshot for the mobile app's Settings screen (or any
 * status dashboard) -- reports presence/health of each optional integration, never a
 * secret value itself. Behind the same Basic Auth as every other /api/* route (see
 * proxy.ts); not added to PUBLIC_PATHS since operational detail (which accounts are
 * configured, how many devices are registered) still isn't meant for a public URL.
 */
export async function GET() {
  const live = getConnectionStatus("live");
  const demoConfigured = isAccountConfigured("demo");

  return Response.json({
    status: "ok",
    metaApi: {
      live: isLiveAccountPaused() ? "paused" : live.status,
      demo: demoConfigured ? getConnectionStatus("demo").status : "not_configured",
    },
    voice: Boolean(process.env.OPENAI_API_KEY),
    currencyStrength: currencyStrengthStatus(),
    news: newsFilterStatus(),
    historicalNews: historicalNewsFilterStatus(),
    push: {
      registeredDevices: deviceStore.all().length,
    },
  });
}
