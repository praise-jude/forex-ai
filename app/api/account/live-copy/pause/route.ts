import { z } from "zod";
import { getCustomerUserId } from "@/lib/account/customerAuth";
import { loadPilotMember, savePilotMember } from "@/lib/members/pilotStore";

export const runtime = "nodejs";

const Schema = z.object({ paused: z.boolean() });

/** The member's own kill switch for their live copy. Resuming is refused when the owner or the safety check paused it. */
export async function POST(request: Request) {
  const userId = await getCustomerUserId(request);
  if (!userId) return Response.json({ error: "unauthorized" }, { status: 401 });
  const parsed = Schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "invalid_input", message: "Send {paused: true or false}." }, { status: 400 });

  const m = await loadPilotMember(userId, "live");
  if (!m) return Response.json({ error: "not_connected", message: "No live account is connected." }, { status: 404 });

  if (parsed.data.paused) {
    if (m.status === "approved") await savePilotMember(userId, { ...m, status: "paused", pausedBy: "member" }, Date.now(), "live");
    return Response.json({ ok: true, status: "paused" });
  }
  if (m.status !== "paused") return Response.json({ ok: true, status: m.status });
  if (m.pausedBy !== "member") {
    return Response.json({ error: "not_yours", message: "This was paused by the service owner or the safety check. Contact support to resume." }, { status: 409 });
  }
  const { pausedBy: _removed, ...rest } = m;
  void _removed;
  await savePilotMember(userId, { ...rest, status: "approved" }, Date.now(), "live");
  return Response.json({ ok: true, status: "approved" });
}
