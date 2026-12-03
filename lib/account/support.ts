/**
 * How customers reach the operator. Set SUPPORT_WHATSAPP (a phone number with country code, digits only,
 * for example 2348012345678) and/or SUPPORT_EMAIL in the server settings. Nothing is shown until one is set,
 * so no made-up contact ever appears on the site.
 */
export interface SupportContact {
  whatsappUrl: string | null;
  whatsappDisplay: string | null;
  email: string | null;
}

export function readSupportContact(env: Record<string, string | undefined> = process.env): SupportContact {
  const digits = env.SUPPORT_WHATSAPP?.replace(/\D/g, "") ?? "";
  const email = env.SUPPORT_EMAIL?.trim() ?? "";
  return {
    whatsappUrl: digits.length >= 8 ? `https://wa.me/${digits}` : null,
    whatsappDisplay: digits.length >= 8 ? `+${digits}` : null,
    email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null,
  };
}
