import { loadCalendarEvents } from "@/lib/calendar/calendarStore";
import type { CalendarImpact } from "@/lib/calendar/calendarModel";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DAY = 24 * 60 * 60 * 1000;
const IMPACTS = ["high", "medium", "low", "holiday"] as const;

/** Our own economic calendar: GET /api/calendar?from=<ms|ISO>&to=<ms|ISO>&currency=USD&impact=high.
 * Default window: yesterday to seven days ahead. Operator-only (the app's normal sign-in gate). */
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  const time = (name: string, fallback: number) => {
    const raw = q.get(name);
    if (!raw) return fallback;
    const n = /^\d+$/.test(raw) ? Number(raw) : Date.parse(raw);
    return Number.isFinite(n) ? n : fallback;
  };
  const now = Date.now();
  const fromMs = time("from", now - DAY);
  const toMs = Math.min(time("to", now + 7 * DAY), fromMs + 366 * DAY);
  const currency = q.get("currency")?.toUpperCase() || undefined;
  const impactParam = q.get("impact")?.toLowerCase();
  const impact = IMPACTS.find((i) => i === impactParam) as CalendarImpact | undefined;
  const events = await loadCalendarEvents({ fromMs, toMs, currency, impact });
  return Response.json({ fromMs, toMs, count: events.length, events });
}
