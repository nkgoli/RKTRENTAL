# The four places

The manager's app has four places: **Today**, **Homes**, **Money** and **Leasing**. What is one step
away from them is in a panel beside the page, not on a page of its own. All other pages belong to one
of the places or to the account (`src/components/shell/nav.ts`), and every address from before still
works.

| Place   | Address       | Built from                                  |
| ------- | ------------- | ------------------------------------------- |
| Today   | `/dashboard`  | `src/lib/today`, `src/components/today`     |
| Homes   | `/properties` | `src/lib/homes`, `src/components/homes`     |
| Money   | `/money`      | `src/lib/money`, `src/components/money`     |
| Leasing | `/leasing`    | `src/lib/leasing`, `src/components/leasing` |

## What colors mean

The same everywhere, and nothing else is colored (`src/styles/color.css`, `data-mark`):

| Mark            | Color         | Meaning                                  |
| --------------- | ------------- | ---------------------------------------- |
| `paid`          | Green         | Paid                                     |
| `way`           | Blue          | On its way from the bank; month to month |
| `late`          | Red           | Needs you: late rent, an urgent repair   |
| `ends` / `soon` | Yellow / pale | A lease that ends within 3 / 6 months    |
| `fix`           | Purple        | A repair                                 |
| `vacant`        | Gray stripes  | Nobody lives there                       |
| `ink` / `plain` | Black / gray  | Chosen; everything else                  |

The heading of an email has them too (`MARKS` in `src/lib/mail/layout.ts`).

Labels (`Badge`) follow them: `success` is green, `info` blue, `danger` red, `warning` yellow, and
`neutral` is everything else, such as an ordinary repair, a draft or an empty home.

## How a place works

- **Its data** is loaded once on the server and kept by the page. `useLive` loads it again through a
  server action after something was saved, and when somebody comes back to the tab after five minutes.
  A place doesn't use `router.refresh()`: Next.js drops a refresh when the address changes before the
  answer is there.
- **What is open** is in the address too (`useAddress`): `/properties?home=<unit>`, `&look=leases`,
  `&only=late`, `&view=list`, `?add=payment`. A link opens it, Back closes it, reloading keeps it.
- **`useBeside`** shows a home, or the choice of one, beside Today and Homes. `follow()` in
  `src/components/shell/go.ts` asks the page first whether it can open a link where it is; otherwise
  the browser goes there.
- **The day it is** goes by whoever reads. `ReaderZone` keeps the browser's time zone in a cookie,
  `rr_zone`, and the session has it as `zone`. `src/lib/reader-day.ts` makes days of it: `todayIn`,
  `dayIn` for a moment, and `dateIn` for one that is written out. A day that somebody typed is kept at
  midnight or at noon in UTC, and stays that day everywhere. A form that shows the day of a moment and
  the action that saves it take the same zone (`momentOn` in `src/lib/maintenance/reported.ts`).
  A letter, a notice or a report as a PDF has the date of whoever sends or prints it.
  What is due, late or over goes by days in UTC (`src/lib/ledger/core.ts`).
- **A place heads itself.** All other pages get their heading, their way back and their buttons from
  the frame (`ManagerShell`, `PageHeader`).

## Who sees what

- A manager sees everything. A helper has areas, one or more of repairs, leasing and money
  (`/team`). `PAGES` in `src/lib/auth/areas.ts` says whose each page is. The bar, **Add**, **Find**
  and the links on a page ask it (`WayTo`), so nobody is shown a way that is closed to them.
- **Today** and **Homes** are for the whole team. `homesFor` (`src/lib/homes/seen.ts`) takes out of
  every home what isn't theirs before it leaves the server: rent, leases or repairs. They look at
  the homes for what is their work, and open them with the first of it (`looksOf`).
- **Repairs** stands in the bar, after Homes, for whoever does repairs and doesn't keep the books.
- The pages of a tenant, a lease and a building leave out the parts that aren't theirs. A note about
  money (`LeaseEvent.area`) is only shown to whoever keeps the books.
- A `Note` (`src/lib/notes`) is about one thing: a tenant, a lease, a home or a building. Those on homes
  and buildings are for the whole team, the others are leasing. A house is no more than its one home,
  so what is written about it is kept with the home, like its repairs. No page of a tenant or an owner
  loads any of them.
- **Messages** (`/inbox`) are leasing. The speech bubble in the bar has how many wait; it is counted
  while the page loads, and holds up nothing.

## Homes

- `src/lib/homes/load.ts` reads all homes of a landlord in one go; `look.ts` says what is on a tile
  for rent, leases and repairs; `plan.ts` puts the homes of a building on floors, by their numbers.
- Buildings are drawn for up to 200 homes. More are shown as a list.
- A building without a home (`Homes.bare`) stands after the others, with **Add unit** in the place
  of one.
- **Edit** under ⋯ changes what a home is like (`FactsForm`, `?home=<unit>&form=facts`), with the
  fields of the dialog on its page (`FactFields` in `src/components/homes/Facts.tsx`). Its lease
  says whether it is occupied, so **Status** is only asked while it is empty, and a house has no
  number.
- **Archived** under ⋯ (`/properties/archived`) lists buildings, and units that were archived by
  themselves.
- Rent is recorded with the same rules as everywhere (`savePaymentAction`), a reminder goes through
  the same check and preview as on `/notifications`.
- Tenants with a lease that was signed outside the app are added on their vacant home (`TenantsForm`,
  `?home=<unit>&form=tenants`; `?add=tenants` asks for the home first). `bringInLease`
  (`src/lib/leases/bring-in.ts`) makes the tenants, an active lease with `eSignStatus`
  `SIGNED_ELSEWHERE` and its charges in one step. `isSigned` is true for it, and it is never sent
  for signature.
- **Upload lease** (`UploadForm`, `?home=<unit>&form=lease`; `?add=lease` asks for the home first)
  does the same on every home. `loadPapers` (`src/lib/leases/paper.ts`) finds the lease that runs,
  the next one and the draft, and what the next one begins with. It opens on the lease that still
  lacks its papers, or else on the next one. With somebody on it who lives there already, that is a
  renewal (`termsSnapshot.renewsLeaseId`): only what the deposit is more than before is charged, and
  rent stays on the lease before until `chargedFrom` (`takenOver` in `src/lib/ledger/store.ts`).
- One that is over (`addPastLease`) is `ENDED` from the start, has no charges and leaves the home as
  it is. It has to fit between the others.
- `signedOnPaper` marks a lease that was written here. A draft starts with it, and the copy that is
  out for signature is void. See [signing](../leases/signing-ui.md).
- `Lease.chargedFrom` is the first rent day that is charged. The ledger owes nothing from before it,
  a renewal takes it over, and **Add earlier rent** moves it back. A deposit that was paid before is
  charged and paid on the day before the lease (`holdDeposit`, reference `manual:<lease>:held`). It
  counts neither as income nor in a payout.
- A lease can't begin before the last tenants of the home have left (`assertAfterOthers`).
- Under the year of rent stands what each tenant's autopay takes next, or that it didn't go through.
  `tenantAutopays` (`src/lib/autopay/office.ts`) says so here, on the rent roll, on the lease and on
  the tenant's page.
- A repair is written down in one step (`src/lib/maintenance/record.ts`): urgent, to do, booked for a
  day, or done. `MaintenanceRequest.bookedFor` is the day somebody comes. A cost becomes an expense of
  the home, or of the building, in the same step.
- What is broken in a building and in none of its homes is the building's own (`Site.repairs`). It has a
  tile across the building while **Repairs** is chosen, and a panel (`BuildingPanel`,
  `?home=<property>`). `siteFor` in `src/lib/homes/seen.ts` leaves it out for whoever doesn't do
  repairs. See [repairs](maintenance-pages.md).

## Today

- `src/lib/today/tasks.ts` turns the homes into rows. They are sorted by how much they matter, and
  the longest waiting comes first. **Coming up** looks 30 days ahead. A row is about a home, or about a
  building where something is broken that belongs to all of it (`Task.at`).
- A row whose thing was done stays where it was, with a check, until the page is opened again.
- The number beside **Today** is how many rows wait. On other pages it is counted while the page loads
  and kept for 20 seconds (`waitingFor` in `src/lib/today/load.ts`).
- The rent of a month is what `loadPaymentsOverview` says, like on `/payments`.
- While nothing was ever rented (`Today.starting`), **First steps** takes the place of the list and the
  sums: a home, then its tenants. The steps stay ticked off until the page is opened again.

## Money

- `src/lib/money/load.ts` reads rent, costs and loan payments of every property, added up by month in
  the database, for as long as there are records. `books.ts` makes everything on the page of them, in
  the browser, so another month or year needs no new answer from the server.
- The sums and the rates are those of `/returns`: the same queries (`aggregateIncome`,
  `aggregateExpenses`), the same loan payments (`loansByMonth`), the same `computeReturns`.
  `tests/db/money.test.ts` compares the two.
- What went to a deposit is no rent, here or on `/returns`. `depositsIn` (`src/lib/ledger/deposits.ts`)
  splits every payment by the ledger's own rules, and `tests/db/deposits.test.ts` compares the two. What
  is kept of one is a payment of the day its statement is sent, and counts like any other.
- **Return** is the cap rate of twelve months: those until the end of what is shown, or until now.
  A property counts from the month of its first income or cost (`recordedIn` in
  `src/lib/returns/core.ts`), here, on `/returns` and in the yearly estimates of ROI analysis. The
  day it was added, a deposit and a loan payment say nothing about when that is.
- With records of fewer than twelve months, the rest of the year is estimated here and on `/returns`
  (`src/lib/returns/year.ts`): the rent of today's leases, what falls due on the loans, and costs
  that came in two months or more at their average. Months that are over count as recorded, and so
  do repairs. For each kind of cost, the yearly amount from the property's ROI details counts where
  it is more. An estimate has a "≈" (`formatRate`). ROI analysis only uses what is recorded.
  `tests/db/yearly-return.test.ts` compares the pages.
- `/money?when=2026-11` opens a month, `?when=2025` a year, `?property=<id>` a property, and
  `?add=cost`, `?add=income`, `?add=loan` or `?add=value` a form. The single costs of a kind are loaded
  when it is opened, 30 at most; the rest is on `/returns`.
- A cost, a loan or a value is entered with the same fields, checks and actions as on `/returns`
  (`components/returns/fields.tsx`, `useEntry`).
- A cost is for all of a property, or for one of its homes (`Expense.unitId`, `RepeatingCost.unitId`,
  checked by `entryPlace` in `src/lib/properties/places.ts`). For a house it is always the property. The
  sums of a property have both. In the return of a home (`src/lib/metrics/scoped.ts`) its own costs
  count in full, and those of the building by its share of the rent. **Costs** beside a home or a
  building is what was spent this year until the end of this month (`spentCents`).
- A cost that repeats is a `RepeatingCost` with the day it is due next. `enterDueCosts`
  (`src/lib/expenses/repeats.ts`) enters what is due as an expense of its own: in the hourly round, and
  before Money or `/returns` is shown. An expense that was entered stays when the cost changes, stops
  or is due on another day. An estimate counts what repeats with its own days and amounts, and
  everything else at its average (`returningCosts`).
- What comes in besides the rent is an `OtherIncome`, or a `RepeatingIncome` that enters them
  (`src/lib/income`). It is written down like a cost, by the same rules (`src/lib/expenses/entry.ts`)
  and in the same forms and lists; `src/components/returns/kinds.ts` says what is different. On
  `/returns` it is behind `?list=income`. `enterDueMoney` (`src/lib/money/due.ts`) enters what is due of
  both. What a tenant pays with the rent is a `Payment`, and never one of these.
- It counts wherever the rent does: in the sums and rates of Money and `/returns`, in the actual returns
  of ROI analysis, among the rents received of `/taxes`, and in what is ready for the owner
  (`planOwnerPayout`). The yield and the chart of the rent have rent alone. In an estimate it goes on
  like a cost does. What was said to come in besides the rent, in the property's ROI details, counts
  where it is more than all of it together.
- A receipt is a `Document` of its expense (kind `RECEIPT`) and goes with it. It isn't under
  `/documents` or in **Find**. The form saves the cost first and then its receipts; when one of them
  fails, the form stays open and tries only those again.
- An improvement (`isOperating` in `src/lib/expenses/core.ts`) is spent money, here and in every cash
  flow. It is no operating cost: NOI, the rates and an estimate leave it out.
- What a property is worth is a `PropertyValue`: an amount for a day, one a day at most. All rules are in
  `src/lib/worth/core.ts`, for Money and `/returns` alike. The last amount counts, up to the end of the
  period that is shown; before the first one it is the purchase price. Nothing is worked out for the days
  in between. The gain of a year (`yearlyGain`) comes from two amounts at least twelve months apart.
  Without two of them the ROI adds 3% (`assumed`).
- What is still owed on a loan follows from its amount, rate and payments (`owedOn` in
  `src/lib/mortgages/core.ts`). It isn't known without an amount, and then there is no equity either, of
  the property or of all together (`standingTogether`). Until a loan is entered, what was borrowed to buy
  the property counts.

### Taxes

- `/taxes` is one step from Money, under **⋯**: `?year=2025` opens a year, `?property=<id>` a property.
  Until the end of April it opens with the year before, whose return is due.
- `src/lib/taxes/load.ts` reads the sums of Money with the same queries, for every year and also of
  archived properties. `core.ts` puts them on the lines of Schedule E in the browser. The numbers are
  those of the form for 2025; the draft for 2026 keeps the ones used here.
- The form has no cents. Every line is rounded, and the totals add up what is on the lines.
- Interest (line 12) is what the lender reports (`LoanInterest`, one per loan and year). Without it,
  `interestDue` (`src/lib/mortgages/core.ts`) works it out from the amount and the rate, for the
  payments that fell due while the home was for rent. It has a "≈" then, and so do the totals. Without
  an amount or a rate the page asks for it: nothing is guessed.
- Depreciation (line 18) is the building without the land over 27½ years, from the middle of the
  month in which it was up for rent to the middle of the one in which it was given up. That is
  `Property.archivedAt`: the day it was archived, until somebody enters another one here. An
  improvement is written off like that from the month it was paid. `tests/taxes/core.test.ts`
  compares the first year with the table of the IRS.
- `/taxes/export` sends a ZIP file: `Summary.csv`, `Costs.csv`, `Other income.csv` where there is any,
  and the receipts, one after the other, so they are never all in memory (`download.ts`,
  `src/lib/zip.ts`). A receipt that can't be read is named as missing in both lists. A cost of one home
  has its number in a column of its own, and so has its other income.

## Leasing

- `src/lib/leasing/load.ts` reads the homes to fill (vacant, or whose tenants leave) and the leases to
  renew (ending within this month and the next two, or with an offer or a next lease on the way).
  `steps.ts` says how far each is and what comes next. Whoever applied before the last lease of a home
  began is history and not shown.
- Applicants are measured by `Organization.minIncomeTimes` and `minCreditScore` (`saveRules`).
  `chooseApplicant` approves somebody whose screening report is there, or takes that back, and records
  `criteria-met` or `criteria-exception`. The incomes of all who are chosen count together.
- `recordReport` (`src/lib/screening/review.ts`) keeps a report from outside the app, under the
  provider `outside` and with who wrote it down. It needs the applicant's agreement. Saved again it
  puts the same report right, and `removeReport` takes it away together with that agreement.
- `src/lib/applications/change.ts` is for everything about an application that is done by hand: it
  enters one, changes it, marks it `WITHDRAWN` and opens one again that was declined or withdrawn.
  One that goes to another home takes its household along, and whoever is chosen at either home is
  measured again. `removal.ts` deletes one, unless a letter went out or a tenant came of it.
- An invitation can be corrected or withdrawn until they apply
  (`src/lib/applications/invitations.ts`, see [Applicant
  invitations](../applications/invitations.md)). After a no, or once they withdrew, the same person
  can be invited again.
- `decline` (`src/lib/screening/decline.ts`) tells somebody no, at any time before a decision. The
  reasons and all that the letter says are stored with it (`Application.declineLetter`), so it still
  reads the same when the rules, the home or the report are different. As long as it hasn't gone
  out, it follows a changed name or home. Opening an application again sets the email aside
  (`setLetterAside`), so that the next no has a letter of its own. `letter.ts` writes it, for the
  screen and for the email. Where a report is there it has the notice of the Fair Credit Reporting
  Act (15 U.S.C. 1681m). A provider's report says who made it; for one from outside the app the
  landlord is asked once, and the next letter has it already.
- Whoever still waits when a lease for the home is signed (`left.ts`) is listed under **Not chosen**
  and on Today, for 90 days after they applied. Only they can be declined together, because only then
  is the reason the same for everybody.
- `leaseForChosen` makes tenants of those who were chosen. Where somebody in the contacts has the same
  email address, it asks first whether that is them.
- A `RenewalOffer` belongs to the lease that ends. The last one sent counts; once that is withdrawn
  (`withdrawnAt`), none does. Tenants answer it at `/home#offer`; a manager can write their answer
  down, change it and undo it, but not over one that came in after the page was loaded (`seen`).
  `/leases/new?renew=<lease>` takes the rent and the last day from an offer they agreed to.
- The market rent comes from `src/lib/comps` and is loaded once a home is opened.

### Listings

- `/rent/<landlord>` has every home a landlord offers, `/rent/<landlord>/<home>` one of them
  (`src/app/rent`, `src/components/rent`). Nobody has to sign in. Both addresses are made when the
  first listing is published (`src/lib/listings/store.ts`) and stay the same after that.
- A `Listing` is open until somebody signs a lease for the home, it is closed, or the home is archived.
  `openSince` (`offered.ts`) works that out every time, so nothing has to run for it. A lease on paper
  that had begun before the listing is the one of the tenants before.
- `offered()` is all that leaves the app: what the manager filled in, the home's size and features, and
  its address where that is shown. The rent is `Unit.listedRent`.
- A photo in a listing is a copy (`src/lib/storage/pictures.ts`): upright, 640 and 1600 pixels wide and
  without what the camera wrote into it, such as where it was taken. It has an address of its own and
  goes when the photo it was made from is deleted, or put where it no longer shows this home. Files of
  the app still need a login.
- A question (`ListingQuestion`) counts once a day per person and text, five a day per person and forty
  per home. Today and Leasing show it until it is answered.
- **Apply** makes an ordinary invitation with `createdBy: 'listing'` (`apply.ts`) and emails its link,
  so whoever applies can read that inbox. Whoever has applied already is told so in the email and not
  on the page. A sandbox shows the email at `/apply/<token>/email`.
- `adWarnings` (`fair.ts`) points at words such as “no kids” or “no Section 8”. It never stops
  anybody from publishing.
- An action of a public form gets its home where the page is made (`SendPage.tsx`). Bound in the form
  itself, it would be a new one each time the server draws it, and a form sent before its scripts have
  loaded would never be answered.

### House rules

- `/leases/rules` (`src/components/rules`), under **⋯**, has what a landlord asks for besides the leases,
  by where it counts (`HouseRule`): in every home, in a building, or in one home for as long as the same
  people stay there. The page of a lease has its own under **Agreement**.
- A rule is no part of a lease, so nothing that was signed changes. `rulesOf` (`src/lib/rules/counts.ts`)
  finds those that count for a lease whenever somebody looks: at `/lease#rule-<id>`, beside a lease
  that is out for signature, and on Home while one is new (`ruleNews`).
- Every change of what a rule says or where it counts raises its `version`. `told` is the version that
  tenants were last to hear of. Whoever signs in the app after a change has read it there.
- `news.ts` emails each tenant what they don't know: that a rule is new, what it says now, or that it is
  gone. It waits a minute, so **Undo** comes in time, and what couldn't be sent goes out with the hourly
  look. `toldOf` says under each rule when that was and whom it didn't reach.
- A rule that is removed is kept with its day. From then on only the team can open its files
  (`readers.ts`).
- `/leases/rules/<id>/print` is a rule as a notice on paper, with its files and without a line to sign on.

## Moving in and out

- A `ConditionReport` belongs to a lease and a move (`MOVE_IN` or `MOVE_OUT`), a `ConditionRoom` to a
  report, and a `ConditionEntry`, a photo or a note, to a room. Landlord and tenant write in the same
  report: `/leases/<lease>/condition` and `/condition?lease=<lease>` show one screen
  (`src/components/condition`).
- **Who may** is in `src/lib/condition/store.ts`. A move-in belongs to the first lease of somebody's
  stay and a move-out to the last: a renewal is no move (`src/lib/leases/tenancy.ts`).
- Opening the page around the day of the move makes the report, with the rooms the home has
  (`roomsOf`), or with those of the move-in when somebody leaves. At any other time **Start** does it.
- Every change raises `version` and takes both confirmations back, except the order of the rooms and
  what leaves everything as it was. Whoever confirms says which version they have seen, so nobody
  confirms something they haven't. Once both have, the report is closed.
- A note is changed, and a photo or a note moved to another room, by whoever added it (`editedAt` says
  so for a note). `day` is the day of the move where it isn't the lease's, and only the landlord sets
  it. The report is asked for around that day (`days.ts`).
- **Signed on paper:** a manager writes down which tenants signed, and when (`tenantBy`, `tenantOn`),
  and it stays with who wrote that (`paperBy`, `paperOn`). With the landlord's own confirmation it
  closes the report for the landlord only. A tenant can still add something, which opens it again, or
  confirm it in the app, which takes its place. **Undo** works until the deposit is settled by it.
- Photos are sent one by one while the page stays usable (`uploads.ts`); one that didn't arrive can be
  sent again.
- The PDF is drawn when it is asked for (`src/lib/condition/pdf.ts`), with the tools that signed leases
  are drawn with (`src/lib/pdf/paper.ts`).
- Today asks for a confirmation once the tenant has given theirs. Homes, the page of the lease and the
  tenant's **Home** show how far a report is (`progressText`).

## Returning a deposit

- When the last lease of somebody's stay is closed, `beginReturns` (`src/lib/deposits/store.ts`) makes a
  `DepositReturn` for it. A `DepositDeduction` is something that is taken off. Looking at a page writes
  nothing, so a lease that was entered by mistake can still be removed.
- What is held, what is unpaid and what goes back is worked out from the ledger each time (`accountOf` in
  `core.ts`), over all leases of the stay. Rent that was paid ahead is held as well.
- **The last day** is that of the signed lease, or of the state's law (`law.ts`, which reads the same
  table as the leases). Some states give more time once something is taken off: then it moves.
  `DepositReturn.dueOn` is another one that the landlord says. It counts as long as it isn't before the
  day they left (`deadlineOf`; `usualDeadline` is the day without it), and is news to the team.
- **Sending** (`send.ts`) goes by what somebody has seen (`seen`): if anything changed since, they look
  again. In one step it draws the letter, marks the payments that were held as given back, enters what
  is kept as a payment and each deduction as a charge, all with `depositReturnId`. **Reopen** undoes just
  that. Until then nothing that was counted can be changed (`isOnStatement`).
- `sentOn` is the day of one that went out before somebody wrote it down here. The letter, the activity
  and the line on Homes go by it, and nobody is asked to mail it. `sentAt` stays the moment it was
  entered, and both sides read it as **Recorded**.
- They may have a next lease by the time one is reopened. If that has a statement which was sent, it has
  to be reopened first. If it only has a draft, the draft takes the other one in (`join`).
- A statement that was sent is kept as it was (`DepositReturn.statement`), whatever is renamed later.
- `news.ts` emails it, once more if somebody asks for that (`emailStatement`), and reminds the landlord.
  `readers.ts` says who has to get it on paper: whomever none of these emails has reached. What a
  state wants to read in the letter, and how it has to be sent, is in `law.ts`.
- One sheet shows it to both sides (`src/components/deposit/Sheet.tsx`): `/leases/<lease>/deposit` and
  `/deposit?lease=<lease>`.

## Messages

- A `Conversation` is between the landlord and the same tenants for good: those who share a home, or
  one of them alone (`members`, their ids in order). Whoever moves in later is in another one and
  doesn't read what was written before. `mayWrite` (`src/lib/messages/store.ts`) says who can begin
  one: with everybody on a lease, or with one tenant. Tenants write to their landlord only.
- A `Message` is stored once and stands in every conversation it went to (`ConversationMessage`), with a
  number that counts up in each of them. What somebody has read is such a number too.
- **Unread** for a tenant is what came after the last one they saw. For the landlord it is what tenants
  wrote since anybody on the team answered, unless one has seen it oneself (`unreadCount`, and
  `loadWaiting` for Today). A message to a whole building answers nobody.
- Each message is sent with a key of its own. Sent again after the answer got lost, it is still the same
  one.
- `/inbox` and `/messages` (`src/components/messages`) keep what they have loaded and ask
  `GET /api/messages` every 15 seconds what is new, as long as somebody looks (`useMessages.ts`).
  `?with=<tenants>` opens a conversation, `?new=1` the list of whom to write to, `?everyone=<property>` a
  message to a building and `?sent=<message>` one that went out.
- What was sent stays as it is, files included. A photo is made smaller in the browser before it leaves.
- The form works without the page's script: the browser sends it and is led back. A script that comes
  while somebody types takes over what is there.
- **Emails** (`src/lib/messages/news.ts`) go to whoever hasn't read a message a minute later, one for
  everything that was written in the meantime. `src/lib/maintenance/news.ts` does the same for new
  repairs and for comments on them.

## Writing a lease

`/leases/new` (`src/components/lease-editor`) covers the frame: `useCover` puts everything behind it
out of reach. It is one draft (`WizardDraft`) with two sides, and every change goes through
`useHistory`, so all of it can be undone.

- **The paper** (`Paper.tsx`) is the lease as it will be signed, with its wording open for editing.
  A yellow block is a fact set beside it, underlined is a value of the wording.
- **The terms** (`People`, `Dates`, `Rent`, `Living`) name what they set with `data-shows`: a value
  (`monthly_rent`), a condition (`PETS_ALLOWED`) or a clause (`#insurance`). That is how a click on
  the paper finds its control, and how the control in use marks its value on the paper.
- Pets, smoking, subletting, quiet hours, insurance, parking and utilities are switches. Smoking and
  subletting are allowed when the clause against them is out of the lease.
- **Monthly charges** (`MonthlyCharges.tsx`) lists what comes [with the
  rent](rent-ledger.md#monthly-charges-and-discounts), each a button to its dialog. The fields are those
  of **Add charge** (`src/components/payments/ExtraFields.tsx`).
- **`problems.ts`** collects what is missing, in the order of the page. It is shown once somebody
  presses **Send to sign**; before that only dates that can't be right and a tenant who is listed
  as another occupant are.
- **`useSaving`** stores a new lease from its first valid dates on and gives the page its address.
  A newer copy from somebody else is never overwritten without asking.
- Without a home, or with a draft for it already, the page asks first (`UnitPicker.tsx`).
- **New tenant** in `People` writes down somebody who never applied (`newTenantAction`). They are a
  tenant from then on, whether the lease is kept or not.

## Templates

- `/leases/templates` (`src/components/templates`) lists the landlord's own, the ones for most homes
  first, and a lease for every state on a map (`StateMap.tsx`). What is open is in the address:
  `?template=<id>` or `?new=TX`, `?new=any`. `?new=1` is the state with the most homes.
- **Use** on a ready-made lease keeps it as a template first, unless there is one that reads exactly
  the same (`readyTemplate`), because a lease points at the version it was written from.
- A property has a template of its own (`defaultLeaseTemplateId`) or goes by its state
  (`defaultTemplate`). `chooseTemplates` sets several at once; `null` gives one back to its state.
- One that was put away (`archivedAt`, `archiveTemplate`) stays for the leases written from it. Whatever
  starts a lease asks for those that are `offered`, so its properties use another until it is back.
  Their `defaultLeaseTemplateId` isn't touched. Its editor leads back to the list, where **Restore** is.
- **The editor** (`/leases/templates/<id>`, `src/components/template-editor`) has the frame, the paper
  and the controls of the lease editor. Fields each lease fills in are shown by their names, the usual
  terms and the landlord's own values by what they say.
- The usual terms are `TemplateContent.defaultFees`: fees, days until late, `rentDueDay` and
  `petsAllowed`. The last two are only stored where they differ from the 1st and from no pets, so older
  templates and their versions still compare as unchanged.
- Smoking and subletting have no switch, here or in a lease, while another clause says something about
  them (`statementsOf`).
- Edits are saved as a draft with a revision, and leases use the published version. **Publish** stops
  at what is unfinished and at clauses that contradict each other; those can be published anyway.

## The tenant's pages

Tenants have no places. **Home** (`/home`) leads to Payments, Lease, Repairs, Report a repair and, in its
bar, to Messages. Each of them leads back (`src/app/(tenant)`, `src/components/shell/TenantShell.tsx`).
They are drawn for a phone and stay one column on a larger screen.

- **How the rent stands** is worked out once, by `rentState` (`src/lib/tenant-pay/state.ts`): the
  color, the words and the button. It is on Home and, while nothing is due, on Payments.
  `loadTenantPayView` has the last rent that is paid (`settled`) and the next one, less what was paid
  ahead (`next`). While something is due, what is due after it isn't asked for but named with its day
  (`later`), and can be paid by hand with it (`open`).
- **Receipts** are named after what they paid, by the order in which the ledger settles charges
  (`buildReceipts`).
- **What comes with the rent**, like parking, is named beside it on Lease and Payments. Home has the
  whole amount of a month (`wholeRent` in `src/lib/ledger/extras.ts`).
- **Autopay** (`/pay/autopay?home=<unit>`) is one form for one home. `agreement`
  (`src/lib/autopay/words.ts`) is what a tenant agrees to, in the same words on the page and in the
  email. What it is going to pay isn't asked for on the other pages (`TenantPayView.autopay`), and can
  still be paid by hand. While nobody takes payments for their lease, the page only says so and has
  **Turn off**.
- **What somebody pays with** is added on the provider's own page: `/pay/methods/new` leads there,
  `/pay/methods/added` saves what they come back with, and both keep the page that asked (`?back=`).
  `providerOf` (`src/lib/payments/provider.ts`) says who takes a landlord's payments, and with what.
  A credit card says what it costs on top (`src/lib/payments/card-fee.ts`).
- **Paying, reporting and commenting** are plain forms. The server answers with a redirect to the page
  that says what came of it (`?notice=`), so a reload never sends anything twice. The shell takes
  `notice` out of the address, so a reload doesn't say it twice either.
- **A slow phone** shows a form before its script is there. `useEarly` (`src/components/ui/early.ts`)
  hands over what was entered by then. A form that keeps its answers in state needs it.
- **A repair** has no columns for what it is, where, and whether somebody may come in. They head its
  description (`composeDescription` and `parseDescription` in `repairs/format.ts`).
- **Who tenants call** is the company, with the number of a manager where it has none. A company that
  gives nothing but its name leaves it to a manager: one with a number, else whoever has been there
  longest (`src/lib/tenant-portal/contact.ts`). The box for messages has that name too, though whoever
  does leasing can answer.
- `_components/parts.tsx` reads through the database and belongs to pages; `Facts.tsx`, `Fold.tsx` and
  `Photo.tsx` can be used in the browser too.

## The company

- `/company` is for managers. `POST /api/company` keeps what they enter (`saveCompany` in
  `src/lib/company/store.ts`), and `loadCompany` is what everything else asks for.
- **A logo** is kept once, as a PNG of 640 × 240 pixels at most without the empty space around it
  (`readLogo`). `seenOnWhite` finds what of it can be seen on paper, in the browser and on the server.
  `/logo/<id>.png` is public. Its `v` changes with the picture, and an email that is out has the new
  one within a day.
- One that isn't twice as wide as tall is a sign rather than a name, so the name stands beside it
  (`needsName`).
- **A letter** begins with `Paper.letterhead`, from `letterheadOf`. It goes out without the logo when
  the file is lost. The PDF of a lease has no letterhead.
- **The landlord of a new lease** has the address and phone of the company where that is its name
  (`reached` in `src/lib/lease-create/start.ts`), whatever the lease before said.

## Checks

`tests/today`, `tests/homes`, `tests/maintenance`, `tests/money`, `tests/income`, `tests/leasing`,
`tests/applications`, `tests/listings`, `tests/condition`, `tests/deposits`, `tests/rules`,
`tests/messages`, `tests/team`, `tests/company`, `tests/lease-editor`, `tests/lease-create`, `tests/lease-templates`,
`tests/shell`, `tests/find`, `tests/look`, `tests/unit/reader-day.test.ts`,
`tests/db/{today,homes,money,other-income,leasing,listings,listing-apply,listing-photos,condition,condition-by-hand,deposit-statements,deposit-news,choose-applicants,applications-by-hand,invitations-by-hand,renewal-offers,lease-template,find,recorded-repairs,reported-repairs,repairs-by-hand,vendors,house-rules,rule-mails,messages,message-mails,repair-mails,team,helper-lists,readers-day,company}.test.ts`, `tests/db/readers-pages.test.tsx` (every page
that writes a day, on an evening in Chicago and in UTC),
and the browser tests
`tests/{today,homes,maintenance,money,leasing,applications,listings,condition,deposits,rules,messages,team,company,lease-create,lease-templates}/*.spec.ts`,
which run at 1440 px and at 390 px. The tenant's pages have
`tests/{tenant-portal,tenant-pay,tenant-repairs}`, and `tests/layout/lines.spec.ts` measures at
three widths that everything on them stands on the same two lines.
