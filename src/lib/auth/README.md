# Authentication setup

Email and password credentials are stored on `User` as nullable scrypt hashes in `passwordHash`. Hashes use a random 16-byte salt and the `scrypt$N$r$p$salt$hash` format; authentication compares the derived key in constant time. There is no plaintext fallback.

The seed sets the Jordan Mills manager and Alex Rivera tenant demo password hashes when `NODE_ENV` is not `production`. Set `SEED_DEMO_PASSWORDS=1` to opt in explicitly when running the seed in production. See the root README's **Demo accounts (dev only)** section for local sign-in details. Do not enable demo accounts on a production system.

Set `ROCKETRENTAL_AUTH_SECRET` to a random value of at least 32 characters for a deployed environment.

## Logins for tenants and owners

A manager's account can do far more than sign a lease, so an emailed link only ever opens the account of a tenant or an owner. `accounts.ts` holds all of it:

- `openTenantAccount` gives a tenant an account without a password, from the email on file. An email belongs to one account across all organizations; one somebody else signs in with is refused.
- `inviteTenant` emails the link to choose a password. Sending a lease does the same as part of the lease email (`src/lib/esign/notify.ts`), for the owner too.
- `/welcome/[token]` sets the password, signs the person in and goes to the lease that waits for them. Opening the page changes nothing, so a mail scanner can't use the link up.
- `tenantLogin` is what the tenant's page shows: no login, invited or active.
- Owners are accounts from the start, because a lease is signed with one. `src/lib/owners/service.ts` adds, changes, invites and removes them. A changed name or phone leaves their sessions and links alone; a new email takes their password away.

The link is an HMAC token with a purpose of its own, `account-invite`: it can't reset a password, and a reset link can't open an account. It lasts seven days and is bound to the account's `updatedAt` and to its having no password. Choosing a password, a changed email or any other change to the account ends it. Two people using the same link at once can't both succeed.

A login nobody has opened follows a changed contact email. One in use stays until a manager moves it on the tenant's page, which ends the old password and sessions.

## Password recovery

`/recover` accepts an email address and returns the same conditional inbox confirmation for known, unknown, ambiguous and rate-limited accounts. Account lookup and delivery run with Next's `after()` callback, outside the public response. The request limiter allows five requests per email or IP in fifteen minutes using the existing process-local limiter; multi-instance deployments also need an edge/shared limiter.

Recovery requires the configured authentication secret (at least 32 characters) and `ROCKETRENTAL_APP_URL` set to the application's canonical HTTPS origin. It is emailed through the mail server in [Email](../../../docs/notifications/email.md), or kept in the outbox with `ROCKETRENTAL_SANDBOX=true`. Explicit sandbox use permits a loopback HTTP origin such as `http://localhost:3100`; only loopback request origins are accepted as a development fallback. With email off for everybody, the page says so before any account lookup. When only one organization's mail server is missing or fails, the answer stays the same as always, because anything else would tell that the account exists.

Reset mail is stored in `EmailDelivery` with kind `PASSWORD_RESET`. Only a sandbox keeps the link in it. It is excluded from the organization-wide notification outbox API and from **View email**; inspect it only through an authorized local database connection. Passwords, reset links and provider exception details are never application-logged.

The fifteen-minute HMAC token has a distinct reset purpose and binds the current `passwordHash` and `updatedAt` version. Reset verifies the token, hashes the new password, and conditionally updates the exact old hash/version in one database statement. Exactly one concurrent request can win; the new hash invalidates every outstanding reset token and the advanced `updatedAt` revokes existing sessions. No Prisma schema change is needed. New passwords require 12–128 characters and confirmation.

Focused verification: `npm test -- tests/auth`. Set `AUTH_RECOVERY_DATABASE_URL` explicitly to a disposable local PostgreSQL database to include the sandbox delivery/concurrent-consumption/replay/session-revocation integration test. That test creates a uniquely named organization and deletes only that fixture on completion.
