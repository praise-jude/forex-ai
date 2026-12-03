import { bearerToken } from "./bearer";
import { isCustomerDisabled } from "./customerSetup";
import { getSessionCookie } from "./sessionCookie";
import { getSessionUserId } from "./sessions";

/**
 * The signed-in customer's user id, or null. The mobile app sends its session as a Bearer token (it has no
 * cookie jar worth relying on); a browser sends the httpOnly session cookie. Either one is the same
 * DB-backed opaque session, so signing out (or deleting the row) ends both.
 */
export async function getCustomerUserId(request: Request): Promise<string | null> {
  const token = bearerToken(request.headers.get("authorization")) ?? (await getSessionCookie());
  if (!token) return null;
  const userId = await getSessionUserId(token);
  // A deactivated customer's open sessions stop working straight away.
  if (userId && (await isCustomerDisabled(userId))) return null;
  return userId;
}
