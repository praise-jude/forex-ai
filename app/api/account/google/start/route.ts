import { buildGoogleAuthUrl } from "@/lib/account/googleOAuth";
import { generateState, setOAuthState } from "@/lib/account/oauthState";
import { TERMS_COOKIE_NAME, TERMS_COOKIE_TTL_SECONDS, LEGAL_VERSION } from "@/lib/account/legal";
import { cookies } from "next/headers";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const state = generateState();
  await setOAuthState(state);
  // The sign-up page sends terms=1 only after the customer ticked the agreement box. It travels in a short-lived
  // httpOnly cookie so the Google callback can require it before it creates a NEW account.
  if (new URL(request.url).searchParams.get("terms") === "1") {
    const store = await cookies();
    store.set(TERMS_COOKIE_NAME, LEGAL_VERSION, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: TERMS_COOKIE_TTL_SECONDS,
    });
  }
  return Response.redirect(buildGoogleAuthUrl(state), 302);
}
