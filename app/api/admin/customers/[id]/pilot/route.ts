import { z } from "zod";
import { findUserById } from "@/lib/account/users";
import { loadPilotMember, savePilotMember } from "@/lib/members/pilotStore";
import { isDemoServer } from "@/lib/members/pilotModel";

export const runtime = "nodejs";

const Schema = z.object({ action: z.enum(["approve", "pause", "resume", "reject"]) });

/** The owner approves, pauses, resumes or rejects a member's demo connection. Behind the operator login. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await findUserById(id))) return Response.json({ error: "not_found", message: "No customer with that id." }, { status: 404 });
  const parsed = Schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "invalid_input", message: "Unknown action." }, { status: 400 });

  const m = await loadPilotMember(id);
  if (!m) return Response.json({ error: "not_connected", message: "This customer has not connected a demo account." }, { status: 404 });

  const { pausedBy: _drop, ...rest } = m;
  void _drop;
  const now = Date.now();
  switch (parsed.data.action) {
    case "approve":
    case "resume":
      // Belt and braces: even the owner cannot approve something that does not look like a demo account.
      if (!isDemoServer(m.server)) return Response.json({ error: "not_demo", message: "That account's server is not a demo server." }, { status: 409 });
      await savePilotMember(id, { ...rest, status: "approved", approvedAt: m.approvedAt || now }, now);
      return Response.json({ status: "approved" });
    case "pause":
      await savePilotMember(id, { ...rest, status: "paused", pausedBy: "admin" }, now);
      return Response.json({ status: "paused" });
    case "reject":
      await savePilotMember(id, { ...rest, status: "rejected" }, now);
      return Response.json({ status: "rejected" });
  }
}
