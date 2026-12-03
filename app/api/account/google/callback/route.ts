import { exchangeGoogleCode } from "@/lib/account/googleOAuth";
import { consumeOAuthState } from "@/lib/account/oauthState";
import { createUser, findUserByEmail, findUserByGoogleSub, linkGoogleAccount, markEmailVerified } from "@/lib/account/users";
import { createSession } from "@/lib/account/sessions";
import { setSessionCookie } from "@/lib/account/sessionCookie";
import { publicOrigin } from "@/lib/account/publicOrigin";
import { cookies } from "next/headers";
import { isCustomerDisabled } from "@/lib/account/customerSetup";
import { recordConsent } from "@/lib/account/consent";
import { TERMS_COOKIE_NAME } from "@/lib/account/legal";

export const runtime = "nodejs";

function redirectToSignin(origin: string, error: string): Response {
  return Response.redirect(`${origin}/account/signin?error=${error}`, 303);
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  // The public address for every redirect below (see publicOrigin.ts), not the tunnel's internal one.
  const origin = publicOrigin(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const expectedState = await consumeOAuthState();

  if (!code || !state || !expectedState || state !== expectedState) {
    return redirectToSignin(origin, "google_state_mismatch");
  }

  let identity: Awaited<ReturnType<typeof exchangeGoogleCode>>;
  try {
    identity = await exchangeGoogleCode(code);
  } catch (error) {
    console.error("[account] Google code exchange failed:", error);
    return redirectToSignin(origin, "google_exchange_failed");
  }

  let user = await findUserByGoogleSub(identity.sub);

  if (!user) {
    // Same email already has a password-based account -- link Google to it rather than
    // creating a second, disconnected account for the same person. Google has already
    // verified this address, so mark it verified here too if it wasn't already.
    const existingByEmail = await findUserByEmail(identity.email);
    if (existingByEmail) {
      await linkGoogleAccount(existingByEmail.id, identity.sub);
      if (!existingByEmail.emailVerifiedAt) await markEmailVerified(existingByEmail.id);
      user = existingByEmail;
    } else {
      // A brand-new account must have agreed to the terms first (the sign-up page's box sets this cookie).
      // Signing in with an existing Google account never needs it.
      const store = await cookies();
      const agreed = store.get(TERMS_COOKIE_NAME)?.value;
      store.delete(TERMS_COOKIE_NAME);
      if (!agreed) return redirectToSignin(origin, "terms_required");
      user = await createUser({
        email: identity.email,
        googleSub: identity.sub,
        name: identity.name,
        emailVerified: identity.emailVerified,
      });
      await recordConsent(user.id, agreed);
    }
  }

  if (await isCustomerDisabled(user.id)) return redirectToSignin(origin, "account_disabled");

  const session = await createSession(user.id, {
    userAgent: request.headers.get("user-agent") ?? undefined,
    ip: request.headers.get("x-forwarded-for") ?? undefined,
  });
  await setSessionCookie(session);

  return Response.redirect(`${origin}/account`, 303);
}
