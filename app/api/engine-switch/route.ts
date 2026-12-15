import { isEngineSwitchOn, isSwitchableEngine, setEngineSwitch, SWITCHABLE_ENGINES } from "@/lib/market/engineSwitchSetting";
import { isDemoOnlyEngine, isEngineOn } from "@/lib/market/signalVisibility";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Dashboard test switches for SMC, Range and Trend (lib/market/engineSwitchSetting.ts): one demo and one live switch each.
function snapshot() {
  return {
    engines: Object.fromEntries(
      SWITCHABLE_ENGINES.map((engine) => [engine, { demo: isEngineSwitchOn(engine, "demo"), live: isEngineSwitchOn(engine, "live"), running: isEngineOn(engine), demoOnly: isDemoOnlyEngine(engine) }])
    ),
  };
}

export async function GET() {
  return Response.json(snapshot());
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { engine?: unknown; scope?: unknown; enabled?: unknown } | null;
  if (!isSwitchableEngine(body?.engine) || (body?.scope !== "demo" && body?.scope !== "live") || typeof body?.enabled !== "boolean") {
    return Response.json({ error: "engine, scope (demo or live) and enabled are required" }, { status: 400 });
  }
  setEngineSwitch(body.engine, body.scope, body.enabled);
  return Response.json(snapshot());
}
