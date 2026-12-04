import Link from "next/link";
import { LegalPage, Section } from "../LegalPage";
import { readBillingConfig } from "@/lib/account/billingModel";

export const metadata = { title: "Terms of service" };

export const dynamic = "force-dynamic";

export default function TermsPage() {
  const billing = readBillingConfig();
  const money = `${billing.currency === "USD" ? "$" : `${billing.currency} `}${billing.price.toLocaleString()}`;
  return (
    <LegalPage title="Terms of service">
      <Section heading="1. What this service is">
        <p>
          Forex AI shows trade ideas, prices and market news produced by software, and may offer help setting up a trading account with a broker
          and a connection service (such as MetaApi). It is an information service. It is not a bank, a broker or an investment adviser.
        </p>
      </Section>
      <Section heading="2. Not advice, no guarantee">
        <p>
          Nothing here is financial advice. Trading is risky and you can lose money. Please read the{" "}
          <Link href="/legal/risk" className="text-sky-400 hover:underline">
            risk warning
          </Link>
          . No profit is promised.
        </p>
      </Section>
      <Section heading="3. Your account">
        <p>
          You must give a real email address and keep your password private. You are responsible for what happens on your account. You must be
          old enough to enter a contract where you live (at least 18), and you must follow the laws that apply to you, including any rules about
          trading where you live.
        </p>
      </Section>
      <Section heading="4. Your broker and connection accounts">
        <p>
          Your broker account and your MetaApi account belong to you. Never share your broker trading password with anyone, including us. We
          never need it. Costs charged by your broker, by MetaApi or by anyone else are yours to pay.
        </p>
      </Section>
      <Section heading="5. Fees">
        {billing.enabled ? (
          <>
            <p>
              Access to trade ideas costs <strong>{money}</strong> for 30 days, paid through Paystack. Paying again before the time ends adds to
              the time you have left. When your paid time ends ({billing.graceDays} extra days are allowed), access stops until you pay again. There
              is no automatic charge.
            </p>
            <p>A fee buys access to information. It is not a promise of any trading result. [The owner and a lawyer should state the refund policy here.]</p>
          </>
        ) : (
          <p>
            There is no charge today. If a fee is introduced, you will be shown the price and asked to agree to it before you pay anything. A fee
            is not a promise of any result.
          </p>
        )}
      </Section>
      <Section heading="5A. Live copy trading and the 20% service fee">
        <p>
          If the owner approves your request for <strong>live copy trading</strong>, trades the autopilot takes (London and Tokyo breakouts) are also
          placed on <strong>your own</strong> live broker account, sized from your balance, with limits on risk per trade, trades per day and a
          daily loss stop. This is your real money and you can lose all of it. Past results do not promise future results. You can pause or
          disconnect at any time; disconnecting deletes the stored connection token. The owner can pause or stop your copying at any time.
        </p>
        <p>
          For this service you pay a fee of <strong>20% of the net profit</strong> made by the copied trades each calendar month (profit after the
          broker&apos;s commission and swap). No fee is charged for a month with a loss, and a loss is carried forward, so later profit first
          has to win it back before any fee is due. The fee is worked out from your own broker history and shown to you as a statement. It is
          separate from any access fee in section 5. [The owner and a lawyer should state how the fee is collected, and confirm what licence or
          registration is needed to offer a profit-share copy-trading service where the owner and the members live.]
        </p>
      </Section>
      <Section heading="6. Acceptable use">
        <p>
          Do not try to break, overload or misuse the service, copy it to resell it, or use it for anything illegal. We may deactivate an
          account that does.
        </p>
      </Section>
      <Section heading="7. Availability and changes">
        <p>
          The service can be slow, wrong or unavailable, and we may change or stop it at any time. We will try to give notice of big changes.
        </p>
      </Section>
      <Section heading="8. Limits on our responsibility">
        <p>
          To the most the law allows, we are not responsible for trading losses, missed or late signals, or problems caused by your broker,
          MetaApi, your internet connection or other outside services. [A lawyer should set the exact wording and limits here.]
        </p>
      </Section>
      <Section heading="9. Ending your account">
        <p>
          You can ask us to delete your account at any time. We may deactivate or delete an account that breaks these terms.
        </p>
      </Section>
      <Section heading="10. Questions">
        <p>Use the support contact shown on this page, if one is listed.</p>
      </Section>
    </LegalPage>
  );
}
