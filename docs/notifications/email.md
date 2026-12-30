# Email

What the app emails, how to turn it on, and what to do when an email doesn't arrive. Payment reminders and application invitations use the same mail server and have their own pages: [payment reminders](payment-reminders.md), [application invitations](../applications/invitations.md).

## What is emailed

| Email          | To                                               | When                                                                                   |
| -------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------- |
| Login invite   | A tenant, an owner or somebody on the team       | **Send invite** on the tenant's page or in the list of owners; being added to the team |
| Lease to sign  | Every tenant and the owner who has not signed    | A lease is sent for signature, or **Email signers** / **Send reminder** on its page    |
| Signed lease   | Everyone who signed, and whoever sent it         | The last signature                                                                     |
| Password reset | Whoever asks for it                              | **Forgot password?** on the sign-in page                                               |
| Code           | The new email of somebody on the team            | **Change email** in their details                                                      |
| Changed login  | The email they had until then                    | Somebody on the team changed their email or password                                   |
| Sign-up        | Whoever asks for an account                      | **Create an account** on the sign-in page                                              |
| Autopay        | The tenant who uses it                           | It is turned on, changed or off; it has paid, or couldn't; the rent goes up            |
| New lease      | Every tenant on the lease                        | It is offered in Leasing or withdrawn there, unless **Email** is off; **Remind**       |
| Link to apply  | Whoever asks for it                              | **Apply** on the page of a home that is listed                                         |
| Question       | Whoever listed the home                          | Somebody asks one on its page                                                          |
| Application    | Whoever invited them or listed the home          | Somebody applies                                                                       |
| Declined       | The applicant                                    | **Decline** in Leasing or on Applications, unless **Email** is off there               |
| Message        | Leasing, or the tenants it was written to        | They haven't read it in the app a minute later                                         |
| New repair     | Whoever does repairs                             | A tenant reports one                                                                   |
| Repair comment | Whoever does repairs, or the tenant              | Somebody writes a comment on a repair                                                  |
| Condition      | Leasing and repairs, or the tenants with a login | The other side confirms a move-in or move-out, or notes that it was signed on paper    |
| Deposit        | Every tenant on the lease                        | **Send** on their deposit statement, unless **Email** is off there; **Email again**    |
| Deposit due    | Whoever keeps the books                          | A week before the last day to return a deposit                                         |
| House rule     | Every tenant it counts for                       | It is added, changed or removed, unless **Email tenants** is off there                 |
| Test           | The manager who asks for it                      | **Send test email** in Integrations                                                    |

- A tenant without a login gets one when their lease is sent. The same email lets them choose a password and then opens the lease. An owner without a password is let in the same way.
- Whoever sends a lease is not emailed about signing it themselves.
- What concerns repairs, leasing or the books goes to all managers and to the helpers whose work it is (`teamToTell` in `src/lib/mail/team.ts`). Each of them can turn **Email notices** off in their account menu; invites, leases to sign and everything about their login still arrive.
- Answers go to whoever sent the invite or the lease.
- A changed email is told to the one before, with a button that takes the login back for 7 days. When it is changed again within that week, the button still goes to the first one only, and the one in between is told without it.
- Nobody has to turn the autopay emails on, and **Email notices** in the tenant's account menu stops only the one that says it has paid. What went wrong is told for as long as that rent is open, up to 30 days. A higher rent is announced once, when it is known, with a button to confirm the new amount. When a manager turned it off, the email says that their landlord did. Whoever has no login any more is told how to answer, without the button.
- A sign-up email goes out once a minute and five times a day at most to the same address. Nothing that was typed in the form is in it, and the app keeps no copy.
- Questions and applications go to everybody who works on leasing once whoever listed the home has left. An answer to a question goes straight to the person who asked.
- The letter to somebody who was declined goes out once. If it couldn't, or wasn't wanted at first, **Email** in the letter on their application sends it as it was written then. An answer goes to whoever sent it.
- What a tenant writes goes to whoever answered them last, or worked on their repair last, as long as it is still their work; else to everybody whose work it is. An answer to such an email goes to the person who wrote, not into the app. That is how a tenant without a login answers.
- What somebody writes in one go comes in one email: it waits until they have been quiet for a minute, five minutes at the longest. A new repair doesn't wait, day or night. One that couldn't be sent is tried again every hour for three days.
- A comment on a repair that is put right or deleted within that minute is emailed as it is then, or not at all. After that, nobody is emailed about it again.
- Files that came with a message are named in its email and opened in the app.
- A deposit statement isn't emailed to tenants who turned **Email notices** off. They, and whoever else no email reached, are named on its page, and **Print letter** is there for them. They have one already that went out before it was written down, so its page names nobody.
- An email about a house rule waits a minute, so it can still be undone. Nobody hears twice what they know, and whoever signed a lease in the app after the rule was there has read it. Tenants who turned **Email notices** off aren't emailed either: the page names them, and **Print** is there for them.
- The reminder about a deposit goes out once, by itself, within the hours below. If it can't get out, it is tried again every hour until the last day. When somebody changes that day, it goes out once for the new one.

## What an email looks like

At the top is the company's logo, or its name, and at the end its name, address, phone and email, as they are under **Company**. While it gives nothing but a name, that is at the end and the app's is at the top. The logo is loaded from the app: where the address in `ROCKETRENTAL_APP_URL` can't be reached, or pictures are turned off, the name stands in its place.

## Emails that go out by themselves

| Email         | To                        | When                                             |
| ------------- | ------------------------- | ------------------------------------------------ |
| Rent due      | Every tenant on the lease | 3 days before the rent is due                    |
| Rent late     | Every tenant on the lease | The day after the grace period, if it isn't paid |
| Repair update | The tenant of the request | Its status changes                               |
| Lease ending  | Every tenant on the lease | 30 days before its last day                      |

All of them are off until a manager turns them on, one by one, under **Reminders → Automatic**. **Preview** shows the email; **History** lists what was sent and why one failed. While some are on, the dashboard says when they can't get out, and which tenant's address was refused until it is corrected or an email arrives.

- Turning one on doesn't bring up the past: rent that was late already, and repairs that changed before, are not emailed about.
- Money on its way counts as paid. When autopay is going to pay the rent, **Rent due** says how much and on which day, and asks only for what is left. A tenant whom the manager has reminded by email since the rent became late gets no second one, unless that one failed or may not have arrived.
- Rent is announced as late within a week or not at all. Rent that was paid in time and is open again because that payment was refunded is not announced.
- Where a tenant has more time for a month's rent, both go by that day.
- No rent is asked for under a lease that still waits for its first signatures, or for after a planned move-out. A lease that was renewed, has no end or has a move-out date is not announced as ending; one that continues month to month says so.
- A repair's email waits a minute, so a wrong status can be put right first. It goes only to a tenant who still has that home, or, when it is about the whole building or a neighbor's home, still lives in the building.
- One email per person and event, however often the server looks. Tenants without a login get it without the button.
- A tenant turns all of them off with **Email notices** in their account menu. That also turns off payment reminders by email, and it stays that way if they get another login.
- Answers go to the manager who turned the email on; about a repair, to whoever changed its status. Nobody gets them whose work it isn't any more: then it is the manager who has been there longest.

The server looks once an hour between 15:00 UTC, when it is morning on the West Coast, and midnight UTC. It has to keep running for that, as the Docker image and `npm start` do. On a host that stops the app between requests, only repair updates, house rules and what somebody writes leave by themselves; the others wait until a signed-in manager calls `POST /api/notifications/run` within the same hours. Autopay takes the rent with the same look, within the same hours. Late fees that are added automatically come with it at any time of the day. That call does both too, and sends the reminders about deposits and whatever is left of messages, repairs and house rules.

## Turn it on

```dotenv
ROCKETRENTAL_SANDBOX=false
REMINDERS_LIVE_ENABLED=true
ROCKETRENTAL_APP_URL=https://rentals.example.com
ROCKETRENTAL_SMTP_HOST=smtp.example.com
ROCKETRENTAL_SMTP_PORT=587
ROCKETRENTAL_SMTP_USER=
ROCKETRENTAL_SMTP_PASSWORD=
ROCKETRENTAL_SMTP_FROM=leases@example.com
```

Restart the server, then use **Integrations → Email and texts → Send test email**.

- `ROCKETRENTAL_APP_URL` is where people open the app: `https`, no path. Links in emails start with it. Without it, invites, leases and password resets aren't emailed.
- `ROCKETRENTAL_SMTP_PORT` is 587 (STARTTLS) or 465 (TLS). The connection is always encrypted, and the server needs a valid certificate and a user name and password.
- `ROCKETRENTAL_SMTP_FROM` is one plain address your mail server may send from. Set up SPF, DKIM and DMARC for its domain, or the emails can end up in spam.
- `ROCKETRENTAL_SANDBOX` is one switch for the whole app. Turning it off also ends mock payments, screening and rent comps; those need a provider of their own from then on.
- Keep the password in your secret store, never in the repository.

An organization can use a mail server of its own. Give it one connected `ProviderConnection` with kind `EMAIL`, provider `smtp` and `settings: { "credentialPrefix": "RR_REMINDER_<NAME>" }`, and set `RR_REMINDER_<NAME>_SMTP_HOST`, `_SMTP_PORT`, `_SMTP_USER`, `_SMTP_PASSWORD` and `_SMTP_FROM`. The shared server is then used for that organization only where an email opens somebody's accounts at every landlord: links to reset a password, codes for a new email, and links that take the old one back.

## Sandbox

With `ROCKETRENTAL_SANDBOX=true` nothing leaves the app. Each email is kept as its reader would have seen it, and **View email** next to the person opens it, link included, so the whole way can be tried: send a lease, open the email, choose a password, sign. Only the organization's managers can open these, because they can hold an invite: a helper reads **Kept, not sent** instead. Password resets, codes and changed logins are never shown there; **Change email** shows its code itself.

Without `ROCKETRENTAL_APP_URL`, links start with the address the manager is using.

Automatic emails and those about messages, repairs and house rules that a sandbox only kept go out once email is live, if they still apply. Everything else is sent again from its page.

## When an email fails

The lease page, the tenant's page, the list of owners, **Reminders → Automatic** and the test email say what happened. An automatic email that failed is tried again every hour while it still applies, unless its address is at fault. One that keeps failing doesn't hold up the others, but after three failures in a row the rest waits for the next hour. A lease that was sent stays open for signature either way; **Email signers** tries again for whoever was not reached, and **Copy signing link** works for people who already have a login.

| Message                                            | `errorCode`                      | Check                                                                            |
| -------------------------------------------------- | -------------------------------- | -------------------------------------------------------------------------------- |
| The mail server refused the user name or password. | `SMTP_SIGN_IN`                   | `_USER`, `_PASSWORD`; some providers want an app password                        |
| The mail server can't be reached.                  | `SMTP_UNREACHABLE`               | `_HOST`, `_PORT`, and that the host allows outgoing connections to it            |
| The mail server has no valid certificate.          | `SMTP_SECURITY`                  | The certificate, its name, and that the port offers TLS                          |
| The mail server refused the sender.                | `SMTP_SENDER`                    | `_FROM`, and that this account may send from it to addresses elsewhere           |
| The mail server refused the address.               | `SMTP_RECIPIENT`                 | The person's email                                                               |
| The address isn't valid.                           | `INVALID_ADDRESS`                | The person's email                                                               |
| The email failed.                                  | `SMTP_ERROR`                     | The mail server's log. "Not now" and a used-up daily limit end up here           |
| The email may not have arrived.                    | `PROVIDER_TIMEOUT`, `SMTP_ERROR` | The connection broke after the email was handed over; ask before sending another |

"Emailed" means the mail server took the email. Whether it reached the inbox is not known here.

An email that failed can be sent again at once. One that left can be followed by another after a minute, and at most ten a day go to the same person about the same thing.

## What is stored

Every email is a row in `EmailDelivery`: who it went to, its text, and `status` (`RECORDED` in a sandbox, otherwise `SENDING`, `ACCEPTED`, `FAILED` or `UNCERTAIN`). A row is written before the email is handed over, and one about the same event goes to the same person once. In live use, links that open an account are replaced with "(private link)" in the stored text and no HTML is kept. Invites, leases to sign and password resets are left out of the outbox API.

## Code

| File                                          | What it does                                                           |
| --------------------------------------------- | ---------------------------------------------------------------------- |
| `src/lib/mail/channel.ts`                     | Live, sandbox or off, and the address links start with                 |
| `src/lib/mail/messages.ts`, `layout.ts`       | The wording, as text and HTML                                          |
| `src/lib/mail/send.ts`, `pace.ts`             | Sends one email, keeps what became of it, limits repeats               |
| `src/lib/auth/accounts.ts`                    | Logins and invites; see [authentication](../../src/lib/auth/README.md) |
| `src/lib/esign/notify.ts`                     | Who is emailed about a lease                                           |
| `src/lib/notifications/notices.ts`, `run.ts`  | What goes out by itself: the rules, and what is due                    |
| `src/lib/autopay/mail.ts`                     | What a tenant hears about their autopay                                |
| `src/lib/listings/{apply,news}.ts`            | The link to apply, and what a landlord hears about a listing           |
| `src/lib/messages/news.ts`                    | What somebody hasn't read in the app                                   |
| `src/lib/maintenance/news.ts`                 | New repairs, and comments on them                                      |
| `src/lib/mail/news.ts`, `team.ts`             | When these go out, and to whom on a landlord's team                    |
| `src/lib/condition/news.ts`                   | What both sides hear about a move-in or move-out                       |
| `src/lib/deposits/news.ts`                    | The deposit statement, and the reminder before its last day            |
| `src/lib/rules/news.ts`                       | House rules: who hasn't heard of one yet, and what they are told       |
| `src/lib/mail/batch.ts`                       | Sends all of these, each once, and tries again what failed             |
| `src/lib/notifications/daily.ts`              | The hourly look, started by `src/instrumentation.ts`                   |
| `src/lib/notifications/reminder-transport.ts` | The SMTP connection                                                    |

Apply the migrations `20261222120000_account_and_lease_emails` and `20261222180000_payment_refund_date` before starting this version.
