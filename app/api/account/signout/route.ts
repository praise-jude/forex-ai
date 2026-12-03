import { bearerToken } from "@/lib/account/bearer";
import { revokeSession } from "@/lib/account/sessions";
import { clearSessionCookie, getSessionCookie } from "@/lib/account/sessionCookie";

export const runtime = "nodejs";

export async function POST(request: Request) {
  // A browser's session is in its cookie, the mobile app's is a Bearer token; either one is revoked.
  const rawToken = bearerToken(request.headers.get("authorization")) ?? (await getSessionCookie());
  if (rawToken) await revokeSession(rawToken);
  await clearSessionCookie();
  return Response.json({ ok: true });
}
