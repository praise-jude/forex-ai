import { z } from "zod";
import { verifyPassword } from "@/lib/account/passwords";
import { findUserByEmail } from "@/lib/account/users";
import { createSession } from "@/lib/account/sessions";
import { setSessionCookie } from "@/lib/account/sessionCookie";
import { isCustomerDisabled } from "@/lib/account/customerSetup";
import { clientIp, limiters, tooManyRequests } from "@/lib/account/rateLimit";

export const runtime = "nodejs";

const SigninSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

// Deliberately the SAME error for "no such account" and "wrong password" -- never lets
// an attacker use this endpoint to enumerate which emails have accounts.
const INVALID_CREDENTIALS = { error: "invalid_credentials", message: "Incorrect email or password." };

export async function POST(request: Request) {
  const ip = clientIp(request.headers);
  const body = await request.json().catch(() => null);
  const parsed = SigninSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "invalid_input", message: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  // Counted per address AND email, so one person guessing a password is slowed down without locking
  // everyone who shares an address.
  const limit = limiters.signin.hit(`${ip}|${parsed.data.email.toLowerCase()}`);
  if (!limit.allowed) return tooManyRequests(limit.retryAfterSeconds);

  const user = await findUserByEmail(parsed.data.email);
  if (!user || !user.passwordHash) {
    // No user, OR a Google-only account with no password ever set -- same generic
    // response either way (see the enumeration note above; a real account existing
    // with only Google sign-in is still not something to reveal to an unauthenticated
    // caller).
    return Response.json(INVALID_CREDENTIALS, { status: 401 });
  }

  const valid = await verifyPassword(parsed.data.password, user.passwordHash);
  if (!valid) {
    return Response.json(INVALID_CREDENTIALS, { status: 401 });
  }

  // Only said after the right password, so it cannot be used to find out which emails have accounts.
  if (await isCustomerDisabled(user.id)) {
    return Response.json({ error: "account_disabled", message: "This account has been deactivated. Please contact support." }, { status: 403 });
  }

  const session = await createSession(user.id, {
    userAgent: request.headers.get("user-agent") ?? undefined,
    ip,
  });
  await setSessionCookie(session);

  // See signup/route.ts: only the mobile app (x-client: mobile) gets the token in the body.
  const sessionToken = request.headers.get("x-client") === "mobile" ? session.rawToken : undefined;
  return Response.json({ id: user.id, email: user.email, emailVerified: Boolean(user.emailVerifiedAt), ...(sessionToken ? { sessionToken } : {}) });
}
