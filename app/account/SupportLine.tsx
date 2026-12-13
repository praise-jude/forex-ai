import { readSupportContact } from "@/lib/account/support";
import { CONTACT_EMAIL, CONTACT_WHATSAPP } from "@/lib/site";

/** Shows how to reach the operator: the server settings if set, otherwise the site's public contact. */
export function SupportLine({ className = "" }: { className?: string }) {
  const { whatsappUrl, whatsappDisplay, email } = readSupportContact({
    SUPPORT_WHATSAPP: process.env.SUPPORT_WHATSAPP || CONTACT_WHATSAPP,
    SUPPORT_EMAIL: process.env.SUPPORT_EMAIL || CONTACT_EMAIL,
  });
  if (!whatsappUrl && !email) return null;
  return (
    <p className={`text-xs text-zinc-400 ${className}`}>
      Need help? Contact support
      {whatsappUrl && (
        <>
          {" "}
          on{" "}
          <a href={whatsappUrl} target="_blank" rel="noreferrer noopener" className="text-sky-400 hover:underline">
            WhatsApp {whatsappDisplay}
          </a>
        </>
      )}
      {whatsappUrl && email && " or "}
      {email && (
        <>
          {!whatsappUrl && " at "}
          <a href={`mailto:${email}`} className="text-sky-400 hover:underline">
            {email}
          </a>
        </>
      )}
      .
    </p>
  );
}
