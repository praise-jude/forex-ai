import { db } from "../db/client";
import { emailVerificationTokens } from "../db/schema";
import { sendVerificationEmail, type SendEmailResult } from "./email";
import { generateToken } from "./tokens";
import { publicOrigin } from "./publicOrigin";

const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Creates a one-time verification link for a customer and emails it. Used by sign-up and by the admin
 * "Resend verification" button, so both build the same link from the public address.
 */
export async function issueVerificationEmail(user: { id: string; email: string }, requestUrl: string): Promise<SendEmailResult> {
  const { raw, hash } = generateToken();
  await db.insert(emailVerificationTokens).values({
    tokenHash: hash,
    userId: user.id,
    email: user.email,
    expiresAt: new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS),
  });
  const verifyUrl = `${publicOrigin(requestUrl)}/api/account/verify-email?token=${raw}`;
  const result = await sendVerificationEmail(user.email, verifyUrl);
  if (!result.success) {
    // Never fabricate success: the link exists, but the real delivery failure is logged so it is visible.
    console.error(`[account] failed to send verification email to ${user.email}: ${result.message}`);
  }
  return result;
}
