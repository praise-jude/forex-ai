import { saveSetup } from "@/lib/account/customerSetup";
import { SetupPatchSchema } from "@/lib/account/customerSetupModel";
import { findUserById } from "@/lib/account/users";

export const runtime = "nodejs";

/** Saves the operator's setup progress for one customer (stage, broker, contact, notes). */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await findUserById(id);
  if (!user) return Response.json({ error: "not_found", message: "No customer with that id." }, { status: 404 });

  const parsed = SetupPatchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: "invalid_input", message: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }
  const setup = await saveSetup(user.id, parsed.data);
  return Response.json({ setup });
}
