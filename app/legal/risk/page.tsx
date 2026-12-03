import { LegalPage, Section } from "../LegalPage";

export const metadata = { title: "Risk warning" };

export default function RiskPage() {
  return (
    <LegalPage title="Risk warning">
      <Section heading="You can lose money">
        <p>
          Trading foreign exchange (forex), oil and other leveraged products is risky. Prices can move fast and against you. You can lose some
          or all of the money in your trading account, and with leverage you can lose more quickly than you expect.
        </p>
      </Section>
      <Section heading="No guarantee">
        <p>
          Trade ideas, signals, prices and news shown here are <strong>information only</strong>. They are not financial, investment or tax
          advice, and no result is promised. Past results, backtests and demo results do not guarantee future results. Strategies that worked
          before can stop working.
        </p>
      </Section>
      <Section heading="Your decisions are yours">
        <p>
          You decide whether to trade, how much to risk and when to stop. Only risk money you can afford to lose. Always use a stop loss. Start
          on a demo account with pretend money before using real money.
        </p>
      </Section>
      <Section heading="Technology can fail">
        <p>
          Software, internet connections, brokers and third-party services (such as MetaApi) can be slow, wrong or unavailable. Orders can be
          delayed, rejected or filled at a different price. A signal can arrive late or not at all. We do not promise the service will always be
          running.
        </p>
      </Section>
      <Section heading="Speak to a professional">
        <p>
          If you are unsure whether trading is right for you, speak to a licensed financial adviser. Check the rules that apply where you live
          before you trade.
        </p>
      </Section>
    </LegalPage>
  );
}
