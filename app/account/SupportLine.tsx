import { readSupportContact } from "@/lib/account/support";

/** Shows how to reach the operator, but only the contact details that have actually been set on the server. */
export function SupportLine({ className = "" }: { className?: string }) {
  const { whatsappUrl, whatsappDisplay, email } = readSupportContact();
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
