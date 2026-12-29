# Rent ledger (lease, unit and property Payments)

One presentation and one set of numbers for every Payments scope. The lease page's Rent ledger was
the preferred reference; the property and unit Payments tabs now use the same card instead of the
older "Charge ledger" table.

## Shared pieces

- `src/components/payments/RentLedger.tsx`: `RentLedger` (title, explicit scope line, actions,
  the **Balance due | Last payment** summary panel) and `RentLedgerRows` (quiet rows: type pill,
  description, "Due Mon D, YYYY", status pill, amount with "$x left" when partly paid, **Details**).
- `src/components/payments/ledger-view.ts`: serializable row view, status pills and date format.
- `src/lib/ledger/property-ledger.ts`: `leaseLedger()` is the one statement used by the lease page,
  and `loadPropertyLedger()` builds each group with it, so a lease reads the same in every scope.

## Terminology

| Before (property)                        | Now (all scopes)                                     |
| ---------------------------------------- | ---------------------------------------------------- |
| Charge ledger                            | Rent ledger                                          |
| Current balance                          | Balance due (Credit on account when negative)        |
| (none)                                   | Last payment: date and amount, settled payments only |
| Balance: $x under every amount           | "$x left" only when partly paid                      |
| View                                     | Details                                              |
| Payment reminders & history (above card) | Reminders & history (card action)                    |

Statuses are shared: Paid, Partially paid, Late, Due, Scheduled.

## Scope rules

- The scope line says what Balance due covers, for example `Whole property · 1 active lease`,
  `Townhome 1 · 1 active lease · 1 ended lease`, `All 8 units · 7 active leases` or
  `This lease only · Townhome 1 · Jan 2026 – Dec 2026`.
- Balance due and Last payment cover the active leases in scope. Ended and terminated leases stay
  listed as collapsed groups with their own balance. If they still carry a balance, a note
  states the amount instead of hiding it.
- Which rent a lease is charged is decided in one place, `rentFrom` in `src/lib/ledger/core.ts`: up
  to its end date, and past it where `Lease.term` says that it goes on, from `Lease.monthlyFrom` if
  that is set, until a planned move-out or the next lease on the home. `src/lib/leases/monthly.ts`
  finds the rent after the end date that was not charged, for **Keep month to month** and **Add
  rent**.
- A month of rent runs from one due day to the day before the next. Where a lease covers part of one,
  its rent is by the day (`rentForDays`), and `Charge.coversThrough` is the last day it is for. The
  parts of a month add up to one month's rent. `Lease.prorateFirstMonth` and
  `Lease.prorateLastMonth` turn it off for the first and the last month. When the same tenants go on
  with another lease, nobody pays for a day twice, whatever the two leases say.
- `fitRent` in `src/lib/leases/rent.ts` brings the rent that isn't paid in line when a lease ends,
  gets another start or end date or a planned move-out, or when the next one takes over (`takeOver` in
  `src/lib/leases/service.ts`). Rent that is paid, or on its way, never changes: a new lease has to
  start after it. What comes off is kept in `Lease.takenRent` and put back before the rent is fitted
  again (`src/lib/ledger/taken.ts`), so another last day counts as if it had been the only one. What
  somebody has changed since stays the way they left it, and no day is charged twice.
- What a lease owes once it is over is decided in one place, `owedCharges` in `src/lib/ledger/core.ts`,
  for every ledger, list, reminder and the tenant portal: rent due after the last day is not owed, a
  deposit that was given back is not asked for again (its row reads **Returned**), and a lease that
  was called off before it began owes nothing. A deposit whose statement was sent reads **Settled**: no
  money goes to it any more, and nobody owes it. What a manager added by hand is owed all the same,
  whenever it is due.
- A payment settles rent that is due first, the oldest before the rest, then deposits, then fees and
  other charges, then whatever comes due next (`settle` in `src/lib/ledger/core.ts`, which also says
  when the next rent comes before these). A fee nobody paid never makes a later rent short.
- Late fees keep to the law of the home's state (`src/lib/ledger/late-fees.ts`): `lateFeeFor` is the
  lease's fee or the state's limit, `daysOfGrace` the lease's days or the state's. A manager adds one
  by hand (`assessLateFee`). With `Organization.lateFeesFrom` set, the hourly round adds them
  (`src/lib/ledger/automatic-fees.ts`) for rent that turned late since then, at most two weeks ago,
  and marks them `Charge.automatic`. What counts is the money that was there on the last day, by the
  date it was received: `correctLateFees` runs after every change to a payment or a charge, and takes
  back or lowers a fee that wasn't earned after all. What a manager waived or changed stays.
- **One lease can go without** automatic late fees (`Lease.lateFeesOff`) or online payments
  (`Lease.onlineOff`): `src/lib/leases/settings.ts`, with its switches in
  `src/components/payments/LeaseSettings.tsx` on the lease and its ledger. A change goes for the
  leases of the same tenants after it too, and a renewal takes both over (`keepSettings`). Late fees
  turned on again are added for rent that turns late from then on (`Lease.lateFeesFrom`).
- Money that is on its way from a bank (`PENDING`) is not deducted from a balance until it arrives.
  Nobody is asked for it again: the tenant's pages and the automatic emails ask for what it leaves
  over (`onItsWay`), and `payRent` in `src/lib/tenant-pay/service.ts` takes one payment at a time for
  a lease, and never more than that. A form pays only for what it showed: once that has changed, it
  takes nothing.
- **Autopay** (`src/lib/autopay`) belongs to a tenant and a home, so it goes on with the next lease.
  `planAutopay` says what it takes and when, from the ledger: the rent of one due day, once
  (`AutopayRun`), less what is paid, never above `Autopay.upTo` and never what was due before
  `Autopay.since`. Parts (`share`) go before whoever pays the rest. A payment that was declined isn't
  tried again.
  Rent it was too late for (`MISSED`) gets no automatic late fee.
  A manager can turn it off (`stopAutopayOf`), and the email says so. Only the tenant can turn it
  on: they agree to what is taken from them. Without online payments it is paused, as it is when the
  landlord takes none at all.
- Every **online payment** (`src/lib/payments`) is on the ledger, as on its way, before the provider is
  asked for the money, with a key of its own (`Payment.requestKey`). When a server stops in between or
  the answer gets lost, `askFor` asks again with the same key, and later looks for the payment there:
  nobody pays twice. `Payment.failure` keeps why no money came, and `failures.ts` has the words for it.
- What tenants pay with is a `PaymentMethod`: what stands for it at the provider, and its last digits.
  One that can't work any more has a `problem`, one that they removed a `removedAt`. Both stay, because
  their payments name them, and neither can be chosen (`usable`).
- A payment has an end even if the provider's message about it got lost. The hourly round asks about
  requests without an answer after two minutes, and about payments older than two days. After a week
  the manager can settle them (`src/lib/ledger/unanswered.ts`, `tests/db/unanswered-payments.test.ts`).
- Rows are newest first and nothing is truncated. The lease tab shows the full statement, including
  scheduled rent and assessed fees, not a three-row excerpt.
- A multi-unit property without a unit filter keeps the per-unit balance table (stacked cards
  at 390px) inside the same card. The table total equals Balance due. Units whose leases have all
  ended stay listed last with an **Ended** status, the previous tenant and "$x on ended lease"
  (or "$x credit on ended lease"); that amount never joins Balance due or the total. Two ACTIVE
  terms on one unit stay one row whose balance is the sum of both.
- Every lease term lists its **Payment history** (date, method, reference, Received/Pending/Failed/
  Returned/Refunded, and any credit not applied to a listed charge). It is folded under the charges,
  and open when the term has no charges, so payment-only history reads "No charges on this lease ·
  $x credit." instead of disappearing. It is also open when the bank owes an answer (**No answer from
  the bank**), and stays open once that was given. Group headings say "Credit $x" when payments exceed
  charges.
- A payment is listed with what came in, and what went back of it is on lines beneath
  (`src/lib/ledger/with-refunds.ts`), for tenants among their receipts too.
- Charge Details name the lease term (heading and period) so the term stays identifiable.

## Actions

- Property/unit: Settings, Reminders & history, Add charge, Record payment (primary), row
  selection with "Record payment for selected" and per-row Details (applied payments).
- Lease: Record payment, Add charge and a trailing-arrow link to the unit/property Payments for
  reminders. Its ledger has the first two.

## Another rent or due day

A lease can ask for another rent, or have it due on another day, from a month of rent on
(`src/lib/ledger/steps.ts`, `tests/ledger/rent-steps.test.ts`).

- `Lease.rentSteps` has them in order, the first from its first day on. It is null where nothing
  changes. `monthlyRent` and `rentDueDay` say what counts today, for lists and letters. On the day
  that a change begins, the hourly round lets them follow (`beginRentChanges` in
  `src/lib/leases/steps.ts`). What is charged goes by the steps, so nothing depends on that round.
- Everything that asks for the rent of a day reads it through `rentOn`, `dueDayOn` and `priceOf`
  (`src/lib/ledger/core.ts`). `LeaseTerms.steps` has to be given, so that nobody forgets them.
- A change begins with a month of rent. Where the due day moves, the days up to the first new one
  are charged by the day.
- Rent that was charged already is changed where it is what the lease asked for (`repriced` in
  `src/lib/ledger/reprice.ts`). Rent that was changed by hand or waived stays as it is.
- Another deposit, pet deposit or move-in fee changes its charge while nobody has paid it. What is
  added to one that is paid is a charge of its own, due today (`src/lib/ledger/setup-changes.ts`).
- Late fees go by when a day of rent was asked for: nobody is late for what was added since.
- Tests with a database: `tests/db/every-term.test.ts`. In a browser: `tests/leases/terms.spec.ts`.

## Monthly charges and discounts

What is charged with the rent of some months, like parking, or taken off it is part of that rent
(`src/lib/ledger/extras.ts`, `tests/ledger/extras.test.ts`). There is one charge for a month, and it is
paid, late or charged by the day as a whole. So autopay, reminders and a move-out have no rule of their
own for it.

- `Lease.rentExtras` has each with its name, its amount (below zero for a discount), and its first and
  last month: `YYYY-MM`, the one that a month of rent begins in. Without a first one it counts from the
  start, without a last one until further notice, also on the lease that renews this one.
- `rentOn` and `priceOf` are the whole rent, which is never below zero. `baseRentOn` is the rent alone:
  what lists, **Edit terms**, an offer and a renewal have as the rent, and what a late fee goes by.
  `LeaseTerms.extras` has to be given, so that nobody forgets them.
- `rentParts` says what a charge is made of, for the ledger and for tenants. A month that a discount
  takes all of has a charge of $0, so that it counts as settled.
- `src/lib/leases/extras.ts` adds, changes and removes one, on the lease and on those after it for the
  same tenants, also on a renewal that is still a draft. One that was charged already can become
  another from a later month on: then it is two, and the first is over by that month. Rent that was
  charged follows the way it does for another rent. Where that changes what is owed today, somebody has
  to confirm it (`OwedChanges`).
- A lease that everybody signed stays signed, and **When signed** says what it had then. One that is out
  for signature is voided and can be sent again.
- A lease that is being written has them under **Monthly charges** beside it
  (`src/components/lease-editor/MonthlyCharges.tsx`), and its table of charges says what the ledger will
  charge: one that is for a single month with its days and what those come to (`extraRows` in
  `src/lib/lease-create/lease-summary.ts`).
- Tests with a database: `tests/db/rent-extras.test.ts`. The screens:
  `tests/payments/monthly-charges.{test.tsx,spec.ts}` and `tests/lease-editor/monthly-charges.test.tsx`.

## Record payment

One form, `src/components/payments/PaymentDialog.tsx`, for money that came in outside the app. It
opens over the page it was asked for on: the rent roll (`/payments?record=<lease>`), a lease and its
ledger (`?record=1`), a tenant (`?record=1`) and the property/unit Payments
(`?record=1&lease=<id>`). Closing or saving takes `record` off the address.

- It asks for the amount (what is owed to begin with), the day it was received and how it was paid
  (`Payment.paidWith`), and optionally for a check or order number and a note. The note is for
  managers; tenants see the day, the amount and how it was paid.
- From the rent roll it can be for every ACTIVE lease, and for an ended one while it still owes
  something (listed apart as **Ended leases**). A lease's own pages offer it for every lease but a
  draft. A stale or foreign id shows a warning and an empty, required lease choice; it never falls
  back to another lease.
- The ledger starts with the month of the earliest payment. A payment dated before that would add the
  rent of the months since, so the form says which months and how much first ("Also adds rent for
  September – October 2026: $3,700.00") and saves on the second press. A day before the ledger can
  reach is refused. A lease that was signed elsewhere starts with `Lease.chargedFrom` instead: an
  earlier payment adds no rent to it and is credit.
- Rules on the server: `src/lib/ledger/received.ts` (tests `tests/ledger/received.test.ts`,
  `tests/db/received-payments.test.ts`), what is typed: `src/lib/ledger/payment-input.ts`. The form
  itself: `tests/payments/payment-dialog.test.tsx` and `tests/payments/record-payment.spec.ts`.

## What becomes of a charge

**Add charge** and **Edit**, in the **Details** of a row, open one form
(`src/components/payments/ChargeDialog.tsx`). The rules are in `src/lib/ledger/charges.ts`. Every
change writes a note to the lease's activity with the name of whoever made it. **Monthly** and
**Discount** in that form are [part of the rent](#monthly-charges-and-discounts).

- **Added by hand** (`isByHand`): the type, the day, the description and the amount can be changed,
  or the charge removed. Every lease but a draft can be charged, also one that is over.
- **From the lease:** its rent, deposit and late fees keep their type, name and day. They can have
  another amount, more time, or be waived: then they stay on the ledger with nothing to pay, so they
  aren't charged again.
- **More time** is `Charge.payBy`, the last day on which it isn't late. Whatever says by when to pay,
  asks for money, takes it or adds a late fee goes by `dueBy` and `graceEnd` in
  `src/lib/ledger/core.ts`. `dueDate` still says which month a rent is for and what is paid first.
- **Rent to come** has no row yet. What a manager makes of it is in `Lease.comingRent`, by the key of
  the charge it is going to be (`src/lib/ledger/coming.ts`), and it is charged that way (`withComing`).
- A form sends along what the charge was when it opened (`stampOf`). Nothing is saved if somebody has
  changed it since.
- What stands on a deposit's statement stays as it is.
- Tests: `tests/ledger/coming.test.ts`, `tests/db/changed-charges.test.ts`,
  `tests/db/charges-by-hand.test.ts` and `tests/payments/{charge-dialog.test.tsx,change-charge.spec.ts}`.

## What becomes of a payment

The **⋯** of a payment (`src/components/payments/PaymentMenu.tsx`) is in Payment history and on the
tenant's page. `actsOf` in `src/lib/ledger/acts.ts` says what is in it, and the services ask the same
rules again. Every change writes a note to the lease's activity with the name of whoever made it.

- **Edit** is for what was entered by hand: everything but the lease can be corrected, or the payment
  removed. An online payment is what its provider says about it, so it only has **Add note**.
- **Refund** takes off what goes back: the payment keeps the rest, and the part that is gone gets a
  row of its own. Online it goes through the provider, with its share of the card's fee
  (`src/lib/ledger/refunds.ts`); a refund that fails goes away again. **Outside the app** writes down
  the day and the way (`refunds-by-hand.ts`), and **Edit** beside it corrects or removes that.
- **Mark as returned** is for a check or a transfer that the bank took back (`returned.ts`). The
  payment is FAILED with `Payment.returnedOn`, so its rent is open again. The fee is a charge that
  names the payment (`Charge.returnedPaymentId`) and goes when the return is undone.
- **Change lease** moves it to another lease of the landlord (`moved.ts`). When that adds rent for
  months before the other ledger began, the form says how much first, as **Record payment** does.
- **Settle** is on a bank payment that has had no answer for a week: the bank is asked once more, and
  if it knows nothing either, the manager says whether the money arrived (`unanswered.ts`). That
  answer can be changed, until the bank says something itself.
- What a deposit statement has settled stays as it is until the statement is reopened.
- Late fees that the change makes too much are taken back (`correctLateFees`).
- Tests with a database: `tests/db/{refunds,returned-payments,move-payment,unanswered-payments}.test.ts`.
  The menu and its forms: `tests/payments/payment-menu.test.tsx`. In a browser:
  `tests/payments/{refunds,online}.spec.ts`.

Equivalent-scope regressions: `tests/ledger/rent-ledger-scope.test.ts`. Component behaviour:
`tests/payments/rent-ledger.test.tsx`. In the browser, at 1280px and 390px:
`tests/ledger/ledger-history.spec.ts` with `tests/ledger/ledger-review-fixtures.ts`.
