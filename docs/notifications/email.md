# Email

What the app emails, how to turn it on, and what to do when an email doesn't arrive. Payment reminders and application invitations use the same mail server and have their own pages: [payment reminders](payment-reminders.md), [application invitations](../applications/invitations.md).

## What is emailed

| Email          | To                                               | When                                                                                |
| -------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------- |
| Login invite   | A tenant or an owner                             | **Send invite** on the tenant's page or in the list of owners                       |
| Lease to sign  | Every tenant and the owner who has not signed    | A lease is sent for signature, or **Email signers** / **Send reminder** on its page |
| Signed lease   | Everyone who signed, and the manager who sent it | The last signature                                                                  |
| Password reset | Whoever asks for it                              | **Forgot password?** on the sign-in page                                            |
| Test           | The manager who asks for it                      | **Send test email** in Integrations                                                 |

- A tenant without a login gets one when their lease is sent. The same email lets them choose a password and then opens the lease. An owner without a password is let in the same way.
- Whoever sends a lease is not emailed about signing it themselves.
- Answers go to the manager who sent the invite or the lease.
- Rent due, late rent, repair and renewal notices are recorded in the outbox and not emailed.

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

An organization can use a mail server of its own. Give it one connected `ProviderConnection` with kind `EMAIL`, provider `smtp` and `settings: { "credentialPrefix": "RR_REMINDER_<NAME>" }`, and set `RR_REMINDER_<NAME>_SMTP_HOST`, `_SMTP_PORT`, `_SMTP_USER`, `_SMTP_PASSWORD` and `_SMTP_FROM`. The shared server is then not used for that organization.

## Sandbox

With `ROCKETRENTAL_SANDBOX=true` nothing leaves the app. Each email is kept as its reader would have seen it, and **View email** next to the person opens it, link included, so the whole way can be tried: send a lease, open the email, choose a password, sign. Only the organization's managers can open these, and password resets are never shown there.

Without `ROCKETRENTAL_APP_URL`, links start with the address the manager is using.

## When an email fails

The lease page, the tenant's page, the list of owners and the test email say what happened. A lease that was sent stays open for signature either way; **Email signers** tries again for whoever was not reached, and **Copy signing link** works for people who already have a login.

| Message                                            | `errorCode`                      | Check                                                                            |
| -------------------------------------------------- | -------------------------------- | -------------------------------------------------------------------------------- |
| The mail server refused the user name or password. | `SMTP_SIGN_IN`                   | `_USER`, `_PASSWORD`; some providers want an app password                        |
| The mail server can't be reached.                  | `SMTP_UNREACHABLE`               | `_HOST`, `_PORT`, and that the host allows outgoing connections to it            |
| The mail server has no valid certificate.          | `SMTP_SECURITY`                  | The certificate, its name, and that the port offers TLS                          |
| The mail server refused the sender.                | `SMTP_SENDER`                    | `_FROM`                                                                          |
| The mail server refused the address.               | `SMTP_RECIPIENT`                 | The person's email                                                               |
| The address isn't valid.                           | `INVALID_ADDRESS`                | The person's email                                                               |
| The email failed.                                  | `SMTP_ERROR`                     | The mail server's log                                                            |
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
| `src/lib/notifications/reminder-transport.ts` | The SMTP connection                                                    |

Apply migration `20261222120000_account_and_lease_emails` before starting this version.
