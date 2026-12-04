import { deleteSetup, loadSetup, saveSetup } from "@/lib/account/customerSetup";
import { SetupPatchSchema } from "@/lib/account/customerSetupModel";
import { deleteConsent } from "@/lib/account/consent";
import { revokeAllSessions } from "@/lib/account/sessions";
import { deleteUser, findUserById } from "@/lib/account/users";
import { deleteLedger } from "@/lib/members/feeStore";
import { deletePilotMember, loadPilotMember, savePilotMember } from "@/lib/members/pilotStore";

export const runtime = "nodejs";

/** Saves the operator's setup progress for one customer (stage, tier, broker, contact, notes) and can
 * deactivate or reactivate them. Deactivating also ends every session they have. */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await findUserById(id);
  if (!user) return Response.json({ error: "not_found", message: "No customer with that id." }, { status: 404 });

  const parsed = SetupPatchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: "invalid_input", message: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }
  const setup = await saveSetup(user.id, parsed.data);
  if (parsed.data.disabled === true) {
    await revokeAllSessions(user.id);
    // A deactivated customer's demo copying stops too.
    const pilot = await loadPilotMember(user.id);
    if (pilot?.status === "approved") await savePilotMember(user.id, { ...pilot, status: "paused", pausedBy: "admin" });
    const live = await loadPilotMember(user.id, "live");
    if (live?.status === "approved") await savePilotMember(user.id, { ...live, status: "paused", pausedBy: "admin" }, Date.now(), "live");
  }
  return Response.json({ setup });
}

/** Permanently deletes a customer: the account, their sessions and tokens (the database removes those with
 * the account), and the operator's notes and consent record. A VIP account cannot be deleted from here. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await findUserById(id);
  if (!user) return Response.json({ error: "not_found", message: "No customer with that id." }, { status: 404 });

  const setup = await loadSetup(user.id);
  if (setup.tier === "vip") {
    return Response.json({ error: "vip_protected", message: "A VIP account cannot be deleted. Change its tier to Standard first." }, { status: 409 });
  }

  await revokeAllSessions(user.id);
  await deletePilotMember(user.id); // removes the stored (encrypted) token too
  await deletePilotMember(user.id, "live");
  await deleteLedger(user.id);
  await deleteSetup(user.id);
  await deleteConsent(user.id);
  await deleteUser(user.id);
  return Response.json({ ok: true });
}
