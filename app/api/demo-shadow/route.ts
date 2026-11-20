import { getDemoShadowOverride, isDemoShadowEnabled, setDemoShadowOverride } from "@/lib/market/demoShadowSetting";
import { isAccountConfigured } from "@/lib/market/metaApiConnection";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Dashboard "Demo shadow" switch (lib/market/demoShadowSetting.ts). Takes effect on the next breakout
// signal -- no restart. OFF by default. `configured` is false until the MetaApi demo account is set up.
function snapshot() {
  return {
    enabled: isDemoShadowEnabled(),
    configured: isAccountConfigured("demo"),
    source: getDemoShadowOverride() === null ? "railway" : "dashboard",
  };
}

export async function GET() {
  return Response.json(snapshot());
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { enabled?: unknown } | null;
  if (typeof body?.enabled !== "boolean") return Response.json({ error: "enabled must be true or false" }, { status: 400 });
  setDemoShadowOverride(body.enabled);
  return Response.json(snapshot());
}
