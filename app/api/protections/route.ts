import { getProtectionOverride, isProtection, PROTECTIONS, setProtection } from "@/lib/market/protectionSetting";
import { loadExecutionConfig } from "@/lib/market/executionConfig";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Dashboard safety switches (lib/market/protectionSetting.ts): one trade per pair, weekly loss limit; demo and live each.
function snapshot() {
  const demo = loadExecutionConfig("demo");
  const live = loadExecutionConfig("live");
  return {
    protections: {
      one_per_pair: { demo: demo.breakoutOneOpenPerPair, live: live.breakoutOneOpenPerPair },
      failed_breakout_cooldown: { demo: demo.failedBreakoutCooldownMin > 0, live: live.failedBreakoutCooldownMin > 0 },
      weekly_limit: { demo: demo.maxWeeklyLossPct > 0, live: live.maxWeeklyLossPct > 0, limitPct: { demo: demo.maxWeeklyLossPct, live: live.maxWeeklyLossPct } },
    },
    chosen: Object.fromEntries(PROTECTIONS.map((p) => [p, { demo: getProtectionOverride(p, "demo"), live: getProtectionOverride(p, "live") }])),
  };
}

export async function GET() {
  return Response.json(snapshot());
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { protection?: unknown; account?: unknown; enabled?: unknown } | null;
  if (!isProtection(body?.protection) || (body?.account !== "demo" && body?.account !== "live") || typeof body?.enabled !== "boolean") {
    return Response.json({ error: "protection, account (demo or live) and enabled are required" }, { status: 400 });
  }
  setProtection(body.protection, body.account, body.enabled);
  return Response.json(snapshot());
}
