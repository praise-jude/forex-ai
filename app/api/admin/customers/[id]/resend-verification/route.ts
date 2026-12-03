import { findUserById } from "@/lib/account/users";
import { issueVerificationEmail } from "@/lib/account/verification";
import { clientIp, limiters, tooManyRequests } from "@/lib/account/rateLimit";

export const runtime = "nodejs";

/** Sends a customer a fresh verification email. Behind the operator login (proxy.ts). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await findUserById(id);
  if (!user) return Response.json({ error: "not_found", message: "No customer with that id." }, { status: 404 });
  if (user.emailVerifiedAt) return Response.json({ error: "already_verified", message: "This email is already verified." }, { status: 409 });

  // The same hourly cap as password resets, so a mistaken double-click cannot flood someone's inbox.
  const limit = limiters.reset.hit(`admin-resend|${clientIp(request.headers)}|${user.id}`);
  if (!limit.allowed) return tooManyRequests(limit.retryAfterSeconds);

  const result = await issueVerificationEmail(user, request.url);
  if (!result.success) {
    return Response.json({ error: "send_failed", message: "The email could not be sent. Check the email settings on the server." }, { status: 502 });
  }
  return Response.json({ ok: true });
}
