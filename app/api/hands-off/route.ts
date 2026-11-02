import { cancelHandsOffUnlock, getHandsOffStatus, isHandsOffDays, requestHandsOffUnlock, startHandsOff } from "@/lib/market/handsOffLock";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The hands-off lock for the dashboard and forex-ai-mobile (handsOffLock.ts). POST
// { action: "start", days } | { action: "request_unlock" } | { action: "cancel_unlock" }.
export async function GET() {
  return Response.json(getHandsOffStatus());
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { action?: unknown; days?: unknown } | null;
  if (body?.action === "start" && isHandsOffDays(body.days)) return Response.json(startHandsOff(body.days));
  if (body?.action === "request_unlock") return Response.json(requestHandsOffUnlock());
  if (body?.action === "cancel_unlock") return Response.json(cancelHandsOffUnlock());
  return Response.json({ error: "invalid_request" }, { status: 400 });
}
