# Plan: members' own trading accounts and paid fees

Status: **not built.** These two pieces move real money for other people, so they wait for decisions
from the owner and for legal advice. Everything else for members (accounts, consent, admin, support) is built.

## Decisions needed from the owner

1. **What is being sold?** Pick one (or more):
   - A. Trade ideas only (already built; just needs billing).
   - B. Help setting up the member's own broker + MetaApi accounts (a one-off service fee).
   - C. The autopilot trading the member's own account (a monthly service fee).
2. **Prices and currency.** One-off setup fee, monthly fee, VIP rules (VIP is currently a label only).
3. **Payment provider.** For a Nigerian business, Paystack or Flutterwave are the usual choices. The owner
   opens the account; the app only needs its secret key and a webhook address.
4. **When someone stops paying.** Deactivate straight away, or allow a grace period? (Deactivate already
   exists: it signs the customer out everywhere.)
5. **Legal.** A lawyer should review the terms, privacy and risk text (drafts are in `app/legal/`) and say what
   licence or registration is needed to sell signals or to trade accounts for others where the owner and
   the members live. This decides whether (C) is allowed at all.

## Billing (needs 1 to 4)

- A `subscriptions` record per customer (plan, status, paid-until), set only by the provider's **signed
  webhook**, never by the browser.
- A "Pay" button on the customer page that opens the provider's hosted checkout (no card details touch this app).
- A daily check: past paid-until and past grace means deactivate (existing `disabled` flag) and email them.
- VIP customers skip billing.
- Admin page shows paid/unpaid and lets the owner grant a free month.

## Trading members' accounts (needs 1C, 5, and billing)

This is a different product from today's single-owner engine. Required before any member trades:

- **Per-member engine state.** Today there is one live account and one demo account (`AccountKey`). Risk
  limits, kill switch, daily-loss halt, cooldown, journal and equity must all become per member.
- **Credentials.** Store only the member's MetaApi account id and a MetaApi token scoped to trading. Never a
  broker password. Encrypt at rest with a server key that is not in the database. Show the token once, never
  return it from any API.
- **Isolation.** One member's failure or loss must never change another member's trades or the owner's.
- **Safe start.** Every member starts in analysis mode, then demo, and the owner (not the member) approves
  going live. A member-visible kill switch that stops only their account.
- **Capacity.** Each connected account costs MetaApi fees and server memory; the server (about 4 GB, shared
  with other sites) limits how many can run. Measure before promising numbers.
- **Support and incidents.** A way to pause one member or everyone, and an audit log of every order.

Suggested order: legal review, then billing for (A)/(B), then a closed pilot with one or two members on **demo
accounts only**, then live.
