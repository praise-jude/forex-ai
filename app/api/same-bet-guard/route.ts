import { loadExecutionConfig } from "@/lib/market/executionConfig";
import { getSameBetOverride, setSameBetOverride } from "@/lib/market/sameBetSetting";

export const runtime = "nodejs";

// Dashboard / mobile "Same-bet guard" switch (lib/market/sameBetSetting.ts). Takes effect on
// the next trade -- no restart.
function snapshot() {
  return {
    enabled: loadExecutionConfig("live").breakoutCorrelationCapEnabled,
    source: getSameBetOverride() === null ? "railway" : "dashboard",
  };
}

export async function GET() {
  return Response.json(snapshot());
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { enabled?: unknown } | null;
  if (typeof body?.enabled !== "boolean") return Response.json({ error: "enabled must be true or false" }, { status: 400 });
  setSameBetOverride(body.enabled);
  return Response.json(snapshot());
}
