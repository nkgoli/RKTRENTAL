# Tenant help

Your manager emails you a link to choose a password, on its own or with your
first lease. It works once, for 7 days; ask for another if it has run out.
After that, sign in at `/sign-in` with that email (in the demo seed:
`alex.rivera@email.com`). The pages are made for phones.

If you already sign in with that email, because another landlord uses the app
too, the link asks for the password you have. From then on signing in asks
which home you mean, and **Switch account** in your account menu changes it.

Forgot your password? Use the link on the sign-in page to get an email with a
new one. That link works for 15 minutes.

## Home (`/home`)

Everything starts here, and the arrow at the top of every other page leads back.

- At the top is how you stand with the rent: late is red, due is yellow, on its
  way from your bank is blue, paid is green. The button leads to paying it.
- Below are your lease, the repairs that are open, your last payments and your
  files. A lease to sign, or the offer of a new one, is there as well.
- The phone and the speech bubble at the top call or write to your manager. The
  phone is there once your manager has given a number.

## Paying rent (`/pay`)

- See what is due and when, what a late fee would be and after which day, and
  your receipts. Once you are paid up, the next rent can be paid early.
- A payment goes to rent first, then to your deposit, then to fees and other
  charges.
- Cash, checks and other money you gave your manager directly are among the
  receipts once they are entered, with how you paid.
- Add a card or bank account (ACH) payment method using the provider's
  secure fields — never email card or bank numbers to your manager.
- Pay in full or in part; a card payment confirms immediately, an ACH
  payment is **On its way** until the bank settles it (a few business days).
  You aren't asked for that money again in the meantime. If the bank sends it
  back, it is due again.
- If your card is declined, nothing is charged and your balance stays as it
  was. Pay again right away, with the same card or another one; late fees
  follow the terms on your lease page.
- After you move out, anything still owed stays here to be paid. No further
  rent is added.

### Autopay (`/pay/autopay`)

**Set up autopay** on that page pays your rent by itself.

- Choose the card or bank account, and the day: the one on which the rent is
  due, or 1, 3 or 5 days before. If you share the home, choose all of the rent
  or your part of it.
- It takes the rent of a month once, less what is paid by then, and never more
  than you agreed to. The deposit, fees, other charges and rent from before you
  turned it on are yours to pay.
- An email keeps what you agreed to, and tells you each time it has paid. If a
  payment doesn't go through, you get an email as well: pay that rent yourself,
  because autopay doesn't try it again.
- When your rent goes up, you are asked to confirm the new amount. Until you do,
  autopay pays the old one and the rest is yours to pay.
- **Change autopay** changes it or turns it off. It ends when you move out.

## Your lease (`/lease`)

See the rent, the term, the deposit, who lives with you and who manages the
home, read the signed lease with all its clauses, and open or download your
files. A lease sent to you is signed from here or from Home. Notice and
move-out dates your manager records appear here too. Earlier leases stay under
**Other leases** with their files.

If your lease continues month to month after its end date, this page says since
when, and the rent goes on until you move out or your next lease starts. For a
month in which your lease starts or ends, you usually pay for those days only.

## Repairs (`/repairs`)

- **Report a repair** asks on one page what it is, where, what happened and how
  soon somebody should come, and whether they may come in while you are out. Add
  up to 5 photos when it helps, for example of a leak or a broken part.
- Choose **Now** only when it can't wait, like no water, no heat or a door that
  doesn't lock, and call your manager too.
- Follow how far it is: Received -> Scheduled -> In progress -> Done. Once a day
  is booked, it says which. Your manager's updates are below it, and you can
  write back there.
- A repair you phoned in is listed here as well once your manager has entered
  it in your name.

## Emails

You are emailed when a lease is ready to sign and when everyone has signed it.
Your manager can also email or text you about overdue rent, and can turn on
emails about rent that is due or late, news of your repairs and the end of
your lease. **Email notices** in your account menu stops those; the emails you
need to sign in or to sign a lease still come, and so does what you have to know
about your autopay. In sandbox/demo deployments nothing is emailed.
