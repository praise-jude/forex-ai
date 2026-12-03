import { z } from "zod";
import { grantFreeDays } from "@/lib/account/billing";
import { findUserById } from "@/lib/account/users";

export const runtime = "nodejs";

const GrantSchema = z.object({ days: z.number().int().min(1).max(365) });

/** The owner gives a customer free paid days (a pilot member, a gift). Behind the operator login. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await findUserById(id);
  if (!user) return Response.json({ error: "not_found", message: "No customer with that id." }, { status: 404 });
  const parsed = GrantSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "invalid_input", message: "Enter a whole number of days from 1 to 365." }, { status: 400 });
  const record = await grantFreeDays(user.id, parsed.data.days);
  return Response.json({ paidUntil: record.paidUntil });
}
