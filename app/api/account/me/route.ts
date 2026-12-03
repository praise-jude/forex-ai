import { getCustomerUserId } from "@/lib/account/customerAuth";
import { findUserById } from "@/lib/account/users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Who is signed in -- lets the mobile app check its saved session is still valid. */
export async function GET(request: Request) {
  const userId = await getCustomerUserId(request);
  const user = userId ? await findUserById(userId) : undefined;
  if (!user) {
    return Response.json({ error: "unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  return Response.json(
    { id: user.id, email: user.email, name: user.name ?? null, emailVerified: Boolean(user.emailVerifiedAt) },
    { headers: { "Cache-Control": "no-store" } }
  );
}
