# Authentication setup

Email and password credentials are stored on `User` as nullable scrypt hashes in `passwordHash`. Hashes use a random 16-byte salt and the `scrypt$N$r$p$salt$hash` format; authentication compares the derived key in constant time. There is no plaintext fallback.

The seed sets the Jordan Mills manager and Alex Rivera tenant demo password hashes when `NODE_ENV` is not `production`. Set `SEED_DEMO_PASSWORDS=1` to opt in explicitly when running the seed in production. See the root README's **Demo accounts (dev only)** section for local sign-in details. Do not enable demo accounts on a production system.

Set `ROCKETRENTAL_AUTH_SECRET` to a random value of at least 32 characters for a deployed environment.

## Who may do what

`User.role` is `MANAGER`, `HELPER`, `OWNER` or `TENANT`. A manager may do everything. A helper may do what is in their `areas`: `REPAIRS`, `LEASING`, `MONEY`, one or several. `areas.ts` is the one place that says what belongs to which:

- `PAGES` lists every page of the team with its areas, `'managers'` or `'team'` for all of them. `opensTo` and `mayOpen` read it, and so do `src/proxy.ts`, the bar, the menus and **Find**. A page folder that is missing in it is refused.
- Every page, server action and API route starts with a guard from `access.ts` of its own: `requireArea('MONEY')` (one of those named is enough), `requireTeam()` or `requireManagerRole()`. `tests/auth/areas.test.ts` compares each page's guard with the table.
- `may(who, 'MONEY')` decides within a page. What somebody may not see is left out on the server, before it is sent to the browser: `homesFor` (`src/lib/homes/seen.ts`), `listedFor` (`src/lib/storage/lists.ts`), `organizationTenants(…, { money })`.
- `WayTo` and `forWhom` show a link only to whoever can open the page.
- `personOf` (`person.ts`) is who somebody is where landlord and tenant write in the same place, a condition report or a conversation: one of the landlord's team, or a tenant. It is null for whoever has no part in it.
- `buildLeaseAccessWhere` (`policy.ts`) decides who sees a lease: a tenant only one they are on. `buildAgreementAccessWhere` is only for reading what was signed, which stays open to whoever signed it after they have moved out.
- A note on a lease has an `area` when it isn't for everybody who can open the lease: what was paid, changed or waived has `MONEY`.
- `tests/isolation` tries every action and every page as each of them. `work.ts` there says for every table and column whose work it is; what a helper must not be told is looked for in each answer.

What the browser keeps says who somebody is; their role and areas are read from the database with every request, so a change counts from the next page on. It doesn't touch `updatedAt` and so signs nobody out, except an owner who joins the team.

`src/lib/team/service.ts` adds, changes, invites and removes them (`/team`). Nobody changes their own access or that of the manager who has been there longest, so there always is one. Removing somebody takes their email, phone, password and areas; the row stays, with the name that their work is signed with. Whoever owns a property needs all access, and becomes a plain owner again when removed.

## Logins by invite

An emailed link opens the account of a tenant, an owner or somebody on the team, as long as nobody has chosen its password. `accounts.ts` holds all of it:

- `openTenantAccount` gives a tenant an account without a password, from the email on file. At one landlord an email belongs to one account; one somebody else there signs in with is refused.
- `inviteTenant` emails the link to choose a password. Sending a lease does the same as part of the lease email (`src/lib/esign/notify.ts`), for the owner too.
- `/welcome/[token]` sets the password, signs the person in and goes to the lease that waits for them. Opening the page changes nothing, so a mail scanner can't use the link up.
- `tenantLogin` is what the tenant's page shows: no login, invited or active.
- `turnOffLogin` (`src/lib/tenants/login.ts`) takes a tenant's login or invite away and stops their autopay. The account stays without a tenant and without a password, because what they signed names it. That signs them out at once and ends every link. The next invite opens the same account again, and `signsInWith` frees its email when somebody who isn't a tenant needs it.
- When two tenants become one (`src/lib/tenants/merge.ts`), the account with a password goes on, that of the chosen one first (`mergedLogin`). The other is deleted, or kept without a password where it signed something.
- Helpers and further managers are invited when they are added to the team (`inviteMember`). A helper without areas is let in nowhere.
- Owners are accounts from the start, because a lease is signed with one. `src/lib/owners/service.ts` adds, changes, invites and removes them. A changed name or phone leaves their sessions and links alone; a new email takes their password away, and so does `turnOffOwnerLogin`. The next invite opens the same account again.

The link is an HMAC token with a purpose of its own, `account-invite`: it can't reset a password, and a reset link can't open an account. It lasts seven days and is bound to the account's `updatedAt` and to its having no password. Choosing a password, a changed email or any other change to the account ends it. Two people using the same link at once can't both succeed.

A login nobody has opened follows a changed contact email. One in use stays until a manager moves it on the tenant's page, which ends the old password and sessions.

## One email, several accounts

Somebody can rent from one landlord, own a property with another and rent out homes of their own. Each is an account of its own in its own organization, and all of them have one password (`logins.ts`):

- `authenticateCredentials` returns every account the password opens. With more than one, signing in opens the one the page is for, or leads to `/accounts` to choose (`choose.ts`). **Switch account** in the account menu leads there as well.
- A session is always one account. `several` in it only says that there are others. `/accounts` finds them again by the same email _and_ the same password hash, never by the email alone, and going on to another one doesn't make the session last longer.
- Whoever is invited by a second landlord enters the password they have instead of choosing one, and the account gets the same hash. The link alone opens nothing then.
- Resetting the password changes it for every account of that email that has one, and signs all of them out. Whoever reads the email could have reset each of them anyway.
- `lockEmail` holds an email while an account is opened, joined or given a new password, so two passwords can't be chosen at the same moment.
- Whoever changes their email at one landlord can end up with two accounts that have the same email and the same password but two hashes. `joinAccounts` gives them one when they sign in, so that **Switch account** finds both.

No landlord is told that somebody has an account with another one.

## Accounts of one's own

`/sign-up` is for landlords; everybody else is invited. `sign-up.ts` holds all of it:

- `signUpMode` says whether anybody can. A sandbox lets them unless `ROCKETRENTAL_SIGN_UP=closed`. In live use it takes `ROCKETRENTAL_SIGN_UP=open` and a mail server that is set up.
- Whoever asks gets an email with a link that works once, for 24 hours. Until they follow it and choose a password there is no account, only a row in `SignUp` with their name, email and company and the SHA-256 of the link's secret. Rows that have run out are removed when the next person asks.
- The form answers everybody alike, before the email is looked up. Whoever has a landlord's account already is told so in the email, which leads to signing in.
- An address gets one email a minute and five a day at most. The form also counts by email and address of the visitor, in memory, like signing in does. Nothing that was typed is in the email, so nobody can send words of their own to a stranger with it.
- `/sign-up/[token]` creates the organization and its manager and signs them in. A tenant or owner who opens an account enters the password they have, as with a second landlord's invite.
- A sandbox sends nothing: `/sign-up/[token]/email` shows the email to whoever asked for it.

`ROCKETRENTAL_TERMS_URL` and `ROCKETRENTAL_PRIVACY_URL` are the pages the form says they agree to. Have both before strangers can sign up.

## Own email and password

Whoever works for the landlord changes both in **Your details** (`own-login.ts`). Each takes the password they have, and wrong ones are counted like at the sign-in page. A change moves `updatedAt` on and so signs out every other device and ends every link to reset the password. The browser it was made in gets a new session, which ends when the one before would have.

- A new password also goes to their other accounts with this email that have the same hash. A new email is for this account only.
- A six-digit code goes to the new email first. Nothing is stored for it: the browser holds a token that is signed with the code, the password hash and the version of the login (`email-code.ts`). It works for 15 minutes, and after five wrong ones no more are taken for as long.
- Where no emails go out, the password alone has to do.
- An email shows who somebody is at every landlord, so what is sent to prove it must not be read by one of them. The code, reset links and the link below go through the mail server that is set up for everybody (`neutralMail`) where there is one. Without it, or in a sandbox, a new email that somebody signs in with anywhere is refused. With it, only one at the same landlord is.

Whoever knows a password could also change the email, and from then on **Forgot password?** wouldn't reach its owner. So the email they had is told, with a link that takes the login back for seven days (`email-back.ts`). It sets a new password too, ends every session, and works once.

- `User.emailChange` holds the email before, when it was changed and to what. The link is an HMAC token of the purpose `email-back`, bound to that change and not to the password, which may be another one by now.
- Of several changes within a week, the first counts: only the email they really had gets a link. Going back to it oneself ends that.
- It ends as well when a manager gives the login another email on the Team page, and it waits while somebody else at this landlord has the old one.

`EmailDelivery` keeps these emails with the kinds `EMAIL_CODE` and `LOGIN_CHANGED`, like a reset link: without the code or the link except in a sandbox, and in no list.

## Password recovery

`/recover` accepts an email address and returns the same conditional inbox confirmation for known, unknown and rate-limited accounts. Account lookup and delivery run with Next's `after()` callback, outside the public response. The request limiter allows five requests per email or IP in fifteen minutes using the existing process-local limiter; multi-instance deployments also need an edge/shared limiter.

Recovery requires the configured authentication secret (at least 32 characters) and `ROCKETRENTAL_APP_URL` set to the application's canonical HTTPS origin. It is emailed through the mail server in [Email](../../../docs/notifications/email.md), or kept in the outbox with `ROCKETRENTAL_SANDBOX=true`. Explicit sandbox use permits a loopback HTTP origin such as `http://localhost:3100`; only loopback request origins are accepted as a development fallback. With email off for everybody, the page says so before any account lookup. When only one organization's mail server is missing or fails, the answer stays the same as always, because anything else would tell that the account exists.

Reset mail is stored in `EmailDelivery` with kind `PASSWORD_RESET`. Only a sandbox keeps the link in it. It is excluded from the organization-wide notification outbox API and from **View email**; inspect it only through an authorized local database connection. Passwords, reset links and provider exception details are never application-logged.

The fifteen-minute HMAC token has a distinct reset purpose and binds the current `passwordHash` and `updatedAt` version. Reset verifies the token, hashes the new password, and conditionally updates the exact old hash/version in one database statement, with the same person's other accounts in the same transaction. Exactly one concurrent request can win; the new hash invalidates every outstanding reset token and the advanced `updatedAt` revokes existing sessions. No Prisma schema change is needed. New passwords require 12–128 characters and confirmation.

Focused verification: `npm test -- tests/auth`. Set `AUTH_RECOVERY_DATABASE_URL` explicitly to a disposable local PostgreSQL database to include the sandbox delivery/concurrent-consumption/replay/session-revocation integration test. That test creates a uniquely named organization and deletes only that fixture on completion.
