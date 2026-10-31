import { getMarketNewsSnapshot, saveNewsGuardEnabled } from "@/lib/market/marketNews";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// News watch for the dashboard and forex-ai-mobile (marketNews.ts); POST flips the news pause.
export async function GET() {
  return Response.json(getMarketNewsSnapshot());
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { enabled?: unknown } | null;
  if (typeof body?.enabled === "boolean") saveNewsGuardEnabled(body.enabled);
  return Response.json(getMarketNewsSnapshot());
}
