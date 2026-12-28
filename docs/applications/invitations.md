# Applicant invitations and submission

Managers, and helpers who do the leasing, invite somebody from a home in **Leasing**, from **Applications → Invite** or from the property's Applications tab. One press makes the invitation and sends its email (`invitePerson` in `src/lib/leasing/invite.ts`). Property and unit context carries into the form and is checked again on the server. An invitation needs a full name, one valid email address, and a unit belonging to an active property in their organization. Inviting the same person to the same home again sends the email again, with a new link if the old one has expired.

Whoever has applied can't be invited to that home again while their application counts. After a no, after they withdrew, once their application is for another home, or once tenants have lived there since, the same invitation begins again (`isOver` in `src/lib/applications/invitations.ts`): it has a new link and nothing filled in, and the earlier application stays as it is.

Somebody who sees a home on its [public page](../ux/places.md#listings) invites themselves: **Apply** there asks for a name and an email address and sends the same invitation to it. `createdBy` is `listing` then. The page has no **Apply** as long as email or the settings below are missing. At most 60 of these emails leave a day for one home. Somebody who asks there after a no reads that they have applied, not what was decided.

## Routes and behavior

| Route                                      | Purpose                                                                           |
| ------------------------------------------ | --------------------------------------------------------------------------------- |
| `/leasing?home=…`                          | Inviting somebody to the home that is open                                        |
| `/applications/send?propertyId=…&unitId=…` | Inviting somebody to any home, with validated preselection                        |
| `/applications/invitations/[id]`           | Preview, copy, send, status, renewal, and correcting or withdrawing an invitation |
| `/applications/invitations`                | Paginated invitation history with property/unit filters                           |
| `/applications` and property Applications  | Recent invitations, saved drafts and submission status alongside existing reviews |
| `/apply/[token]`                           | Public, invitation-scoped form, saved draft and submission receipt                |
| `/apply/[token]/email`                     | Sandbox only: the email somebody would have got who asked for a link              |
| `/rent/[landlord]/[home]/apply`            | Public: asking for a link to apply                                                |
| `POST /api/applications/invitations`       | Creation, for whoever does the leasing                                            |
| `POST /api/applications/invitations/[id]`  | Send or renewal, for whoever does the leasing                                     |
| `POST /api/applications/submit`            | Token-authorized draft save or submission                                         |

`ApplicationInvitation` is separate from `Application`. Invitations and saved drafts do not enter screening, household, lease or submitted-application counts. On submission, a transaction creates exactly one `SUBMITTED` application and links it to the invitation. Existing single-applicant grouping and review behavior remains intact. The applicant may correct their full name; the email address and the home are for the office to change. To submit, they give a phone number, the day they want to move in and their monthly income; a saved draft can leave these out. Nothing else is asked.

The applicant explicitly confirms their details before submitting. This confirmation is **not screening authorization**. No consent or screening report is created; the existing review continues to show awaiting consent and blocks screening. A provider-specific consent collection flow is outside this implementation.

## Correcting and withdrawing

**Edit invitation** (`correctInvitation`) puts the name, the email address or the home right until somebody applies with the invitation. For another address or home it has a new link, which still has to be sent, and the old one stops working. What was filled in goes along to another home. For another address it is deleted, so that nobody reads it who hasn't written it. An address has one invitation for a home: one that still counts is in the way, and one that is over makes room.

**Withdraw invitation** (`withdrawInvitation`) deletes it with what was filled in and its email attempts. The same person can be invited again.

Neither works once they have applied. The application itself can be changed then, see `src/lib/applications/change.ts`.

## Delivery configuration

| Setting                          | Requirement                                                                                                                                                                                                                                                                           |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `APPLICATIONS_PUBLIC_ORIGIN`     | Trusted HTTPS origin only, with no credentials, query, fragment or path. Never derived from request headers. Loopback HTTP is allowed only with explicit sandbox mode. A sandbox without the setting uses `ROCKETRENTAL_APP_URL`, or `http://localhost` with the app's port.          |
| `APPLICATIONS_INVITATION_SECRET` | Dedicated, high-entropy server secret of at least 32 characters, stable across server instances and restarts. Used for AES-256-GCM encryption of copyable tokens at rest. Back up and restrict this key. A sandbox without the setting makes its key from `ROCKETRENTAL_AUTH_SECRET`. |
| `ROCKETRENTAL_SANDBOX=true`      | Records a sandbox email attempt and makes no network send. A connected non-mock email provider blocks dispatch in sandbox.                                                                                                                                                            |
| `REMINDERS_LIVE_ENABLED=true`    | Required for live SMTP through the existing reminder transport. This switch is shared with payment reminders; coordinate deployment accordingly.                                                                                                                                      |
| Mail server                      | `ROCKETRENTAL_SMTP_HOST`, `_PORT` (465 or 587), `_FROM` (one email address), `_USER`, `_PASSWORD`; see [Email](../notifications/email.md). Secrets stay in server configuration. TLS is required.                                                                                     |
| Organization email connection    | Optional, for a mail server of its own: one connected non-settings `EMAIL` connection with provider `smtp`, whose `settings.credentialPrefix` (`RR_REMINDER_[A-Z0-9_]+`) starts the same five settings.                                                                               |

Apply the migration and generate the Prisma client before starting the updated server. The new migration is `20261026000000_application_invitations`; existing migrations are unchanged.

Invitations reuse `reminder-transport.ts` and its SMTP configuration, TLS, timeout and error classification. Invitation attempts have their own durable table; a sandbox invitation does not masquerade as a delivered `EmailDelivery` row.

| Observed state  | Manager meaning                                                                                |
| --------------- | ---------------------------------------------------------------------------------------------- |
| No attempt      | Invitation exists; no email has been attempted. Copying a link does not change this.           |
| `UNCONFIGURED`  | **Email wasn’t set up**. Copy still works, and the email can be sent once it is.               |
| `MOCK_RECORDED` | **Kept, not sent**: a sandbox sends nothing.                                                   |
| `SENDING`       | **Email unconfirmed**: the outcome is pending. A process failure can leave this state pending. |
| `ACCEPTED`      | **Emailed**: the provider accepted it. Whether it arrived is not known.                        |
| `FAILED`        | **Email failed**. It can be sent again at once.                                                |
| `UNCERTAIN`     | **Email unconfirmed**: a timeout or an ambiguous error. It can be sent again after a minute.   |

No invitation UI labels SMTP acceptance as delivered. There is no delivery webhook, bounce inbox, or automatic reconciliation for invitation SMTP, and nothing is sent again by itself. When nobody knows what became of an email, whoever does the leasing can send it again a minute later: an invitation that arrives twice is better than none.

## Access and replay protections

- Every read/write of the landlord's side requires the manager role or the leasing area (`requireArea('LEASING')`) as it is now, and organization scope. Other helpers and the owner, tenant and admin roles cannot invoke these operations. Unit/property membership and active-property status are checked server-side; composite database foreign keys enforce organization membership.
- Tokens contain 32 cryptographically random bytes, expose no applicant or scope identifiers, and expire after seven days. The lookup uses a SHA-256 hash; recoverable copies are authenticated ciphertext. A token authorizes only that invitation. Treat the link as a bearer secret and share it only with its applicant.
- Public pages disable caching, indexing and referrer propagation. Configure reverse-proxy/access-log redaction for `/apply/*` and avoid collecting these URLs in analytics. Applicant POSTs carry the token in the JSON body.
- Request keys and unique constraints protect creation and send replays. The same normalized email/unit pair returns the existing invitation, until what came of it is over.
- Database row locks serialize saves, submissions, renewals, corrections, withdrawals and send claims. Creating an invitation and giving one another address or home take turns within an organization. Submitted data cannot be changed by a late draft. Repeated/concurrent submissions return the existing receipt. A committed send claim precedes the external transport call; process failure never triggers a blind resend.
- An expired, unsubmitted link can be renewed by whoever does the leasing. Renewal increments its generation and invalidates the old token. Old-generation sends and repeated renewal requests are rejected.
- Unless the last email with a link failed, the next one can go out after a minute. Each link generation permits at most ten email attempts, including unavailable/failed attempts. The valid link remains available for copying at that limit.
- JSON schemas reject injected organization, unit, email and consent fields on applicant submission. Same-origin checks apply to all POST endpoints. Invalid, expired and inactive public links share a generic unavailable page.

## Verification

Verified on the retained task checkout using a dedicated local PostgreSQL database on port 5497 and a production `next start` server on port 3297. Only synthetic `example.test` applicants and sandbox/stub transports were used. No real applicant was contacted.

- `prisma validate`, all 25 migrations deployed, and `prisma migrate status`: passed. No existing migration content changed. A full database/schema diff found only the pre-existing `LeaseTemplateItem` index-name mismatch between the lease-template migration's long name and Prisma's generated name; no invitation drift was present.
- `npm run build`: passed. Verified production build ID: `DsMMwOtC9hLZCkDdDXS9d`. `tsc --noEmit`, scoped ESLint, and `git diff --check`: passed. The build emits the existing multi-lockfile tracing-root and Prisma package-configuration deprecation warnings.
- With `RUN_DB_INTEGRATION=1` against the isolated database, `vitest run --config vitest.config.ts tests/applications tests/db/application-invitations.test.ts tests/workspace/leasing/applications-light.test.tsx tests/screening tests/notifications`: **92 tests passed across 15 files**, none skipped. Covers real PostgreSQL concurrency/constraints; current-role and organization scope; malformed, expired and rotated tokens; draft and submitted replay; no fabricated consent; accepted, failed, uncertain, sandbox and unavailable delivery; API session/origin/input boundaries; and existing screening, notification and UI regressions.
- Production configured-Playwright checks passed at 1280×1000 and 390×844: property/unit preselection, creation/preview, link copy, intentional sandbox send, draft save/reload, explicit confirmation, submit/receipt reload, manager tracking and existing review. Screening remained disabled without consent. No horizontal overflow on checked pages; keyboard Tab moved from property to unit. Axe WCAG 2 A/AA and 2.1 AA checks found zero violations on the manager creation and applicant form at both sizes.
- Negative browser checks passed: invalid/expired links, expired-link renewal and old-token rejection, an authenticated mismatched property/unit POST (404), an unauthenticated manager POST (401), immediate resend throttling, and unavailable email with working copy. Temporary connected-live-provider metadata deliberately triggered the sandbox refusal and was removed afterward.
- Database evidence from `tests/applications/browser-fixtures.ts evidence`: the desktop and mobile synthetic applicants each have one `SUBMITTED` application, zero consents, zero reports and one `MOCK_RECORDED` attempt.

The configured browser occasionally lost its MCP session; checks were resumed after read-only reconnection. The final observations above are completed checks. Early selector/auth-origin setup failures are not counted as successful checks. Native Edge, live SMTP/inbox delivery, and the whole-project test suite were not run.

### Retained screenshots

Images are local evidence, excluded from Git. They remain under `.playwright-mcp/` in this task's retained checkout:
`C:/Users/nkgol/RocketRental/.orchestra/workspaces/@52ea1wf6wrystkzbf0l/repository`.

| Flow                              | Desktop                                   | 390px                                    |
| --------------------------------- | ----------------------------------------- | ---------------------------------------- |
| Create with property/unit context | `applications-create-1280.png`            | `applications-create-390.png`            |
| Preview and private link          | `applications-preview-1280.png`           | `applications-preview-390.png`           |
| Applicant form                    | `applications-applicant-1280.png`         | `applications-applicant-390.png`         |
| Submission receipt                | `applications-submitted-1280.png`         | `applications-submitted-390.png`         |
| Manager submitted status          | `applications-tracking-1280.png`          | `applications-tracking-390.png`          |
| Existing application review       | `applications-review-1280.png`            | `applications-review-390.png`            |
| Email unavailable/copy            | `applications-email-unavailable-1280.png` | `applications-email-unavailable-390.png` |

Additional captures: `applications-applicant-draft-1280.png`, `applications-sandbox-1280.png`, `applications-resend-390.png`, `applications-invalid-390.png`, `applications-expired-390.png`, and `applications-renew-390.png`.

The optional `tests/applications/browser-fixtures.ts` helper requires an explicit `APPLICATION_INVITATION_TEST_FIXTURES=1`, sandbox mode and a local database URL. Its `prepare`, `block-email`, `restore-email` and `evidence` commands are for the isolated seeded test database only. Run with the repository's `prisma/os-userinfo.mjs` preload in restricted Windows environments. Never point it at a shared or live database.
