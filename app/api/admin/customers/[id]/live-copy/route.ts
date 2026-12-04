import { z } from "zod";
import { findUserById } from "@/lib/account/users";
import { isLiveServer } from "@/lib/members/pilotModel";
import { loadPilotMember, savePilotMember } from "@/lib/members/pilotStore";

export const runtime = "nodejs";

const Schema = z.object({ action: z.enum(["approve", "pause", "resume", "reject"]) });

/** The owner approves, pauses, resumes or rejects a member's LIVE copy connection. Behind the operator login. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await findUserById(id))) return Response.json({ error: "not_found", message: "No customer with that id." }, { status: 404 });
  const parsed = Schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "invalid_input", message: "Unknown action." }, { status: 400 });

  const m = await loadPilotMember(id, "live");
  if (!m) return Response.json({ error: "not_connected", message: "This customer has not connected a live account." }, { status: 404 });

  const { pausedBy: _drop, ...rest } = m;
  void _drop;
  const now = Date.now();
  switch (parsed.data.action) {
    case "approve":
    case "resume":
      // Belt and braces: not a demo server, and the member must have accepted the risk statement.
      if (!isLiveServer(m.server)) return Response.json({ error: "not_live", message: "That account's server is a demo server." }, { status: 409 });
      if (!m.ackAt) return Response.json({ error: "no_ack", message: "The member has not accepted the real-money risk statement." }, { status: 409 });
      await savePilotMember(id, { ...rest, status: "approved", approvedAt: m.approvedAt || now }, now, "live");
      return Response.json({ status: "approved" });
    case "pause":
      await savePilotMember(id, { ...rest, status: "paused", pausedBy: "admin" }, now, "live");
      return Response.json({ status: "paused" });
    case "reject":
      await savePilotMember(id, { ...rest, status: "rejected" }, now, "live");
      return Response.json({ status: "rejected" });
  }
}
