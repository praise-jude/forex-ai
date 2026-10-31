import { sendTestPush } from "@/lib/market/pushNotifier";

export const runtime = "nodejs";

// forex-ai-mobile Settings' "Send test notification" -- returns Expo's real verdict.
export async function POST(_request: Request, { params }: { params: Promise<{ deviceId: string }> }) {
  const { deviceId } = await params;
  return Response.json(await sendTestPush(deviceId));
}
