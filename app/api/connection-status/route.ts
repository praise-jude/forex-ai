import { getConnectionStatus } from "@/lib/market/metaApiConnection";
import { dataAccountKey } from "@/lib/market/livePause";

export const runtime = "nodejs";

// Reports the connection that actually supplies market data -- normally "live", but the
// demo account while the live account is paused (see livePause.ts's dataAccountKey). `source`
// tells the header which one it is, so it never claims "LIVE" for a paper account.
export async function GET() {
  const source = dataAccountKey();
  return Response.json({ ...getConnectionStatus(source), source });
}
