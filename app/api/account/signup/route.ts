import { z } from "zod";
import { hashPassword } from "@/lib/account/passwords";
import { createUser, findUserByEmail } from "@/lib/account/users";
import { createSession } from "@/lib/account/sessions";
import { setSessionCookie } from "@/lib/account/sessionCookie";
import { issueVerificationEmail } from "@/lib/account/verification";
import { recordConsent } from "@/lib/account/consent";
import { LEGAL_VERSION } from "@/lib/account/legal";
import { clientIp, limiters, tooManyRequests } from "@/lib/account/rateLimit";

export const runtime = "nodejs";

const SignupSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(8, "Password must be at least 8 characters"),
  name: z.string().trim().min(1).optional(),
  // Required: a customer cannot create an account without agreeing to the terms, privacy policy and risk warning.
  acceptTerms: z.literal(true, { message: "Please agree to the terms, privacy policy and risk warning." }),
});

export async function POST(request: Request) {
  const ip = clientIp(request.headers);
  const limit = limiters.signup.hit(ip);
  if (!limit.allowed) return tooManyRequests(limit.retryAfterSeconds);

  const body = await request.json().catch(() => null);
  const parsed = SignupSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "invalid_input", message: parsed.error.issues[0]?.message ?? "Invalid input" }, { status: 400 });
  }

  const existing = await findUserByEmail(parsed.data.email);
  if (existing) {
    return Response.json({ error: "email_taken", message: "An account with this email already exists." }, { status: 409 });
  }

  const passwordHash = await hashPassword(parsed.data.password);
  const user = await createUser({ email: parsed.data.email, passwordHash, name: parsed.data.name });
  await recordConsent(user.id, LEGAL_VERSION);

  await issueVerificationEmail(user, request.url);

  // Signed in immediately -- email verification is tracked separately (emailVerifiedAt)
  // and surfaced on /account, not a gate on using the account at all in Stage 1.
  const session = await createSession(user.id, {
    userAgent: request.headers.get("user-agent") ?? undefined,
    ip,
  });
  await setSessionCookie(session);

  // The mobile app has no cookie jar to rely on, so it asks (x-client: mobile) for the session token
  // in the response body and sends it back as `Authorization: Bearer`. Browsers never get it in JSON.
  const sessionToken = request.headers.get("x-client") === "mobile" ? session.rawToken : undefined;
  return Response.json({ id: user.id, email: user.email, emailVerified: false, ...(sessionToken ? { sessionToken } : {}) });
}
