import { getProfitGuardSettings, PROFIT_GUARD_MAX, PROFIT_GUARD_STEP, setProfitGuardSettings } from "@/lib/market/profitGuard";

export const runtime = "nodejs";

// Profit alert / auto-close settings for the dashboard and forex-ai-mobile (profitGuard.ts).
const withLimits = () => ({ ...getProfitGuardSettings(), step: PROFIT_GUARD_STEP, max: PROFIT_GUARD_MAX });

export async function GET() {
  return Response.json(withLimits());
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { alertUsd?: unknown; autoCloseUsd?: unknown } | null;
  setProfitGuardSettings({
    ...(typeof body?.alertUsd === "number" ? { alertUsd: body.alertUsd } : {}),
    ...(typeof body?.autoCloseUsd === "number" ? { autoCloseUsd: body.autoCloseUsd } : {}),
  });
  return Response.json(withLimits());
}
