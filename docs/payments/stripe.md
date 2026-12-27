# Rent through Stripe

Tenants pay rent from a bank account or with a card, and the money goes straight into the landlord's own Stripe account. RocketRental never holds it and takes no part of it. The landlord pays Stripe's fees.

**Where this stands:** it is built, and tested against a stand-in for Stripe (`tests/support/stripe.ts`). It has not run against Stripe itself yet. Go through [Try it](#try-it) before the first real rent.

## Turn it on

1. Open an account at [Stripe](https://dashboard.stripe.com) for whoever runs this server, and switch on **Connect** there. Landlords get accounts of their own under it.
2. Put its test key in `STRIPE_SECRET_KEY` (`sk_test_…`) and leave `ROCKETRENTAL_SANDBOX=true`. A sandbox takes no key for real money.
3. Tell Stripe where the app is, so that it reports what happens to a payment:

   ```bash
   npm run stripe:webhook -- https://rent.example.com
   ```

   It prints `STRIPE_WEBHOOK_SECRET=…`, once. Keep that with the key. After an update that needs more reports, run it again: the secret stays the same.

4. Restart the server. **Payments → Payment settings → Online payments** now has **Set up**.
5. For real money: `ROCKETRENTAL_SANDBOX=false`, `ROCKETRENTAL_APP_URL` with the https address of the app (people come back to it from Stripe's pages), the live key, and step 3 once more with that key. Accounts made with a test key are not used then: every landlord sets up again.

On your own computer, Stripe can't reach the app. Its command line tool passes the reports on, and prints the secret to use:

```bash
stripe listen --forward-connect-to localhost:3000/api/webhooks/stripe
```

### Try it

With a test key no money moves, and the settings say **test mode**. Use Stripe's [test details](https://docs.stripe.com/connect/testing) for the landlord and its [test cards and bank accounts](https://docs.stripe.com/testing) for a tenant.

- [ ] A landlord sets up online payments, and the settings say **by bank or card**.
- [ ] A tenant adds a card and a bank account, and pays with both. The bank payment turns from **On its way** into paid.
- [ ] A card without enough money says so, and the rent stays open.
- [ ] Autopay takes a rent that is due.
- [ ] A refund in the app arrives at Stripe, and one made at Stripe arrives in the ledger.
- [ ] Switching online payments off and on again keeps the tenants' cards.

## What a landlord sees

| Payment settings                    | What it means                                                                                  |
| ----------------------------------- | ---------------------------------------------------------------------------------------------- |
| **Set up**                          | Opens an account at Stripe and leads to its page, which asks who they are and where money goes |
| **Stripe needs your details**       | Something is missing before tenants can pay. **Continue** leads back there                     |
| **Stripe is checking your details** | Nothing to do. The page is asked again whenever somebody looks, and once an hour               |
| **by bank or card**                 | Tenants can pay. While one of the two isn't ready, only the other is named                     |
| **Stripe needs more details by …**  | Tenants can pay, until that day. Home says so as well                                          |
| **Stripe can't take this account**  | Stripe has refused it. Its dashboard says why                                                  |
| **test payments, no money moves**   | A sandbox without a key: tenants practice with test cards                                      |
| **not connected to Stripe yet**     | This server has no key and isn't a sandbox. Payments from outside the app can be recorded      |

The switch turns it off: nobody can pay online then, autopay pauses, and what was paid stays paid. Turned on again, it is the same account. A single lease has a switch of its own, on its **Payments** tab (`Lease.onlineOff`).

Until a landlord's account is ready, a sandbox offers test payments. After that it never does again, so test money can't mix with rent.

## Cards and their fee

Stripe keeps 2.9% + 30¢ of a card payment and 0.8%, at most $5, of one from a bank ([Stripe's prices](https://stripe.com/pricing)). **Cards** switches cards off: tenants then pay from a bank account only.

**Tenants pay the card fee** adds a fee on top of the rent. It is off until a landlord turns it on, and it follows the rules of the card companies and the states:

- Only a **credit card** costs more. Debit and prepaid cards never do, and neither does a card that Stripe doesn't know enough about.
- It is **2.9%** of what is paid, a little less than what Stripe keeps. A landlord who has agreed on a lower price with Stripe should leave it off: the fee may not be higher than what the card costs them.
- In **Oklahoma** it is **2%**. In **Connecticut, Maine and Massachusetts** there is none, because the law forbids it. What counts is the state of the home.
- It stands on a line of its own before the tenant pays, in what they agree to with autopay, and among their receipts.
- A **refund** through Stripe gives as much of it back: all of it with all of the rent, half with half. Stripe keeps its own fee. Money that you give back **Outside the app** has no fee with it.

Before turning it on:

- Visa wants to be told 30 days ahead, through Stripe. Stripe's [rules for card fees](https://docs.stripe.com/payments/cards/surcharge) say how.
- Stripe has a field of its own for such a fee. It was still a preview when this was written, so RocketRental sends the fee as part of the amount and with a note. Ask Stripe whether that is enough for your account.
- Other states have conditions as well, such as a notice or the total price in dollars. Colorado, Minnesota and New York are among them. Ask a lawyer about yours.

Sources, read in December 2026: [Connecticut § 42-133ff](https://law.justia.com/codes/connecticut/title-42/chapter-739/section-42-133ff/), [Maine 9-A § 8-509](https://legislature.maine.gov/statutes/9-A/title9-Asec8-509.html), [Massachusetts c. 140D § 28A](https://malegislature.gov/Laws/GeneralLaws/PartI/TitleXX/Chapter140d/Section28a), [Oklahoma SB 677](https://www.oklegislature.gov/cf_pdf/2025-26%20ENR/SB/SB677%20ENR.PDF), [Colorado § 5-2-212](https://law.justia.com/codes/colorado/title-5/consumer-credit-code/article-2/part-2/section-5-2-212/), [Minnesota § 325G.051](https://law.justia.com/codes/minnesota/2022/chapters-324-341/chapter-325g/section-325g-051/), [New York Department of State](https://dos.ny.gov/system/files/documents/2024/04/2024-04-10-dos-dcp-credit-card-surcharge-one-page-reference-guide.pdf), [Visa's questions and answers](https://usa.visa.com/content/dam/VCOM/global/support-legal/documents/merchant-surcharging-qa-for-web.pdf).

## What happens to a payment

- **A card** is paid or declined at once. **A bank account** takes up to four business days; until then the payment is **On its way**, and nobody is asked for that rent again.
- When a bank can't confirm an account at once, Stripe sends a small deposit there. The tenant confirms it on Stripe's page before the account can be used: **Confirm the small deposit**, among the payment methods, leads there.
- The ledger has a payment before Stripe is asked for the money, with a key that Stripe counts once. When an answer gets lost, the server asks again within the hour. Nobody pays twice.
- A bank can take money back for weeks after it has arrived. The payment then fails with **Taken back by the bank**, the rent is open again, and that account can't be used any more.
- **Refund** in the app sends back all of a payment or a part of it. What was refused can be tried again, and the same refund never goes out twice.
- Refunds, disputes and closed bank accounts are followed wherever they happen, in the app or at Stripe. Of money that a landlord gives back at Stripe itself, the rent counts first and the card's fee last.
- A landlord who disconnects the app at Stripe, or closes the account there, has online payments off from then on.

## What it doesn't do

- No page for a card whose bank wants to ask the tenant again (3-D Secure). Such a payment fails with **Not confirmed with the bank**; another card or a bank account works.
- No payouts to owners. You pay them yourself and record it under Payments.
- Without the reports of step 3, card payments still work and the server finds out about bank payments by itself, two days after they were made and then every hour. Refunds, disputes and removed cards at Stripe stay unknown; money that went back can be entered as a refund **Outside the app**.

## In the code

| What                                                   | Where                                                               |
| ------------------------------------------------------ | ------------------------------------------------------------------- |
| Everything that is said to Stripe, and what it answers | `src/lib/providers/stripe/`                                         |
| Which provider takes a landlord's payments             | `src/lib/payments/provider.ts`                                      |
| Accounts, saved methods, reports, cards and their fee  | `src/lib/payments/{accounts,methods,reports,settings,card-fee}.ts`  |
| Asking for money, and asking again                     | `src/lib/payments/online.ts`, `src/lib/ledger/unanswered.ts`        |
| Refunds, and money that a bank takes back              | `src/lib/ledger/{refunds,news}.ts`                                  |
| The stand-in, and the tests that use it                | `tests/support/stripe.ts`, `tests/{providers,db,isolation}/stripe*` |

The API version is pinned in `src/lib/providers/stripe/server.ts`. When an update of the `stripe` package brings a newer one, read what has changed, set it there, and go through **Try it** again.
