import { getSmcDemoOverride, isSmcDemoSwitchOn, setSmcDemoOverride } from "@/lib/market/smcDemoSetting";
import { isSmcDemoOnly } from "@/lib/market/signalVisibility";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Dashboard "SMC (demo only)" switch (lib/market/smcDemoSetting.ts). SMC trades on the demo account only.
function snapshot() {
  return { enabled: isSmcDemoSwitchOn(), demoOnly: isSmcDemoOnly(), source: getSmcDemoOverride() === null ? "server" : "dashboard" };
}

export async function GET() {
  return Response.json(snapshot());
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { enabled?: unknown } | null;
  if (typeof body?.enabled !== "boolean") return Response.json({ error: "enabled must be true or false" }, { status: 400 });
  setSmcDemoOverride(body.enabled);
  return Response.json(snapshot());
}
