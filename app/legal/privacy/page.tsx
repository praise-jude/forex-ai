import { LegalPage, Section } from "../LegalPage";

export const metadata = { title: "Privacy policy" };

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy policy">
      <Section heading="What we collect">
        <ul className="list-disc space-y-1 pl-5">
          <li>Your email address, and your name if you give one.</li>
          <li>A scrambled (hashed) version of your password. We cannot read your password.</li>
          <li>If you sign in with Google: the email, name and a Google account identifier Google gives us.</li>
          <li>Sign-in details: the time, your internet address and your browser or phone type, to keep accounts safe.</li>
          <li>That you agreed to our terms, and which version, and when.</li>
          <li>Notes the service owner keeps to help set you up (such as your broker name and how to reach you). Never passwords or tokens.</li>
        </ul>
      </Section>
      <Section heading="Why we use it">
        <p>
          To run your account, send you verification and password-reset emails, keep the service secure, show you trade ideas, and help you get
          set up. We do not sell your information.
        </p>
      </Section>
      <Section heading="Who else handles it">
        <p>
          Our website is hosted on a server we rent and delivered through Cloudflare. Emails are sent through Resend. If you connect a trading
          account, MetaApi and your broker handle that connection under their own policies. We only share what these services need to do their job.
        </p>
      </Section>
      <Section heading="How long we keep it">
        <p>We keep your account details while your account exists. Sign-in records are kept for a limited time. When your account is deleted we remove your account, sign-ins and notes.</p>
      </Section>
      <Section heading="Your choices">
        <p>You can ask to see, correct or delete your information at any time using the support contact listed on this page.</p>
      </Section>
      <Section heading="Security">
        <p>
          We take reasonable steps to protect your information, but no system is perfectly secure. Use a strong password you do not use anywhere
          else, and never share it.
        </p>
      </Section>
    </LegalPage>
  );
}
