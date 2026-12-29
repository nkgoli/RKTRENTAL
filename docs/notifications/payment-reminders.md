# Overdue payment reminders

This service adds email/SMS reminders that a manager reviews and sends, alongside the [emails that go out by themselves](email.md#emails-that-go-out-by-themselves). It uses the existing ledger allocation and RENT_LATE message library. It does not change authentication, signing, PDF or payment settlement behavior. Deploy the migrations and regenerate Prisma before using it:

```powershell
npm.cmd ci
npm.cmd run db:migrate
node node_modules/prisma/build/index.js generate
```

## Manager workspace

Property/unit overdue summaries link to `/notifications` with their scope. Monthly totals remain limited to the current month's active charges; the separate overdue amount uses all eligible persisted arrears, including ended leases and assessed fees. Reminder history remains available when a lease is paid. A property-wide lease selection is retained in the URL through reload.

The manager workspace uses authenticated server actions and `PaymentReminders.preview(actor, leaseId, channel, review)` to bind an explicitly reviewed recipient subset and edited subject/body. `review` is `{ recipients: [{ tenantId, subject, body }] }`; duplicate IDs, unknown fields, empty selections, subject header breaks, NUL characters and oversized content are rejected. A subject is 1–200 characters, a body 1–2,000, and a preview supports at most 30 selected contacts. Tenant IDs must belong to the selected scoped lease and be currently eligible for that channel. Contact addresses and ledger amounts always come from the server. Ambiguous selections start unchecked in the UI.

Reviewed snapshots have `reviewVersion: 1` and a server-selected `transport` name. The fingerprint binds the exact stored content, contacts, selection, channel, transport, scope and current ledger state. Dispatch reconstructs eligibility and compares the complete audit snapshot before reservation and again before claiming each selected attempt. A transport change invalidates the preview, so a reviewed sandbox test cannot turn into a live send. The UI also rejects a preview whose sandbox/live mode differs from the displayed availability. JSONB object key ordering does not affect validation. Attempts and persistent history use the exact reviewed messages. Existing default HTTP previews remain supported.

Nobody gets a second one by accident. When one of the chosen people got one in the last 12 hours, or may have, nothing goes out and the page asks first; **Send again** then sends the same preview. Nobody is asked about somebody who didn't get one, so an email that failed can be sent again at once, and so can one to the other tenant of the lease. When the answer to a send never arrives, **Try again** repeats the same operation with the same key, which can't go out twice. Nothing is stored in the browser. When only some of several people got theirs, the others stay chosen.

Drafts stay on the page after errors, including session expiry; changing content or recipients requires a fresh preview. When the balance changed meanwhile, the page loads it again, and with it every part of the messages that nobody edited. Sending is disabled during submission, and review receives keyboard focus once mounted.

A late home's panel in **Homes** has a small form for the same reminder. It uses the same actions and answers (`src/components/notifications/send.ts`).

The suggested message names the amount and the home and is signed with the landlord's name. An email shows that name as its sender, and an answer goes to whoever sent it.

## HTTP contract

All manager endpoints require a current authenticated `MANAGER` session. Owner, tenant and admin roles are rejected. Organization and manager come from the verified session; property, unit, tenants and contact addresses come from the selected lease in that organization. The HTTP routes below retain their identifier-only request contract; edited previews use the authenticated manager actions described above. Requests cannot supply contact addresses, amounts or organization IDs. JSON bodies reject unknown fields; cookie mutation requests with a foreign Origin are rejected. Responses contain personal contact information and must be displayed only in the authenticated manager workspace; do not cache them.

| Endpoint                                       | Request                                                                                       | Successful response                                                                                  |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `POST /api/payment-reminders/preview`          | `{ "leaseId": "…", "channel": "EMAIL" }` or `SMS`                                             | Persisted preview with `id`, `createdAt`, `expiresAt`, `snapshot`, scope and fingerprint             |
| `POST /api/payment-reminders/dispatch`         | `{ "previewId": "…", "idempotencyKey": "<UUID>" }`, and `"again": true` once somebody said so | Persisted operation plus `attempts`; inspect each status, never label the whole response “delivered” |
| `GET /api/payment-reminders/history?leaseId=…` | Lease ID                                                                                      | Latest 100 dispatched operations, newest first, including content and per-recipient attempts         |
| `POST /api/payment-reminders/reconcile`        | `{ "attemptId": "…" }`                                                                        | Current attempt after a provider lookup, or a safe error requiring operator investigation            |
| `PATCH /api/payment-reminders/preferences`     | `{ "emailRemindersEnabled": true, "smsRemindersEnabled": false }`                             | Updated flags for the authenticated tenant only                                                      |

Show the preview's as-of date, overdue amount, pending amount, charge breakdown, every recipient, exact subject/body and excluded contacts/reasons before enabling Send. Balances are the **shared lease balance**; do not sum the amount once per cotenant. A preview expires after 10 minutes. Only its creating manager can dispatch it; other managers in the same organization can view dispatched history. Create a UUID before Send and retain it through network retries. Retry the same preview/key, then refresh history; a successful HTTP response does not prove delivery.

`snapshot` contains `kind: RENT_LATE`, `leaseId`, `propertyId`, `unitId`, `channel`, UTC `asOf`, integer `amountCents` and `pendingCents`, `charges: [{id, kind, dueDate, outstandingCents}]`, `recipients: [{tenantId, recipient, subject, body}]`, and `excluded: [{tenantId, reason}]`. Snapshot and rendered content are persisted; the dispatch API never accepts client edits to them. Timestamps are ISO strings in JSON. IDs are opaque.

Balances allocate only `SUCCEEDED` payments, in the ledger's order: rent, then deposits, then fees and other charges (`settle` in `src/lib/ledger/core.ts`). Failed/refunded payments do not settle debt. Pending payments are disclosed without reducing unpaid amounts. Future charges are excluded. Rent must be past the lease grace period; persisted assessed late fees include today, while other charges must be before today (UTC). Fees are never projected or assessed by reminders. Ended/terminated leases remain eligible for past arrears; draft leases are excluded. The service reads actual persisted ledger charges; use the normal billing workflow to post any missing charges before previewing.

Email uses the tenant email, falling back to its linked user's email, and requires both tenant `emailRemindersEnabled` and the existing user's `emailNotificationsEnabled` preference. SMS uses tenant phone, falling back to user phone, and requires explicit `smsRemindersEnabled` (default false). Email addresses are validated and normalized; SMS goes to a number in E.164 (`+` and 8–15 digits), and a US number typed any usual way is made into one (`textTo` in `src/lib/phone.ts`). Contacts are deduplicated within a lease. An opted-out matching contact suppresses that shared address/number even if another cotenant has it enabled. The preferences endpoint allows a tenant to change only its own flags and never overrides the global email opt-out. `emailRemindersEnabled` is on for a new tenant, also for an applicant who was promoted; **Email notices** in the account menu of their login sets it. A manager, or a helper with **Money**, turns either on or off on the tenant's page (`setReminders` in `src/lib/notifications/preference.ts`). Texts are turned on only after they say that the tenant agreed. Emails that a tenant turned off with **Email notices** stay off: the switch says who did it and can't be pressed.

## Status and recovery

| Status          | Meaning                                                                                                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `READY`         | Dispatch reserved durably; no transport call claimed yet                                                                        |
| `SENDING`       | Attempt claimed and stored before external I/O; outcome pending                                                                 |
| `MOCK_RECORDED` | Sandbox audit row only; no provider or delivery                                                                                 |
| `ACCEPTED`      | SMTP relay accepted or Twilio queued/sent the message; delivery unconfirmed                                                     |
| `DELIVERED`     | Authenticated Twilio delivery callback or provider reconciliation confirmed delivery                                            |
| `FAILED`        | Provider explicitly rejected or reported failed/undelivered                                                                     |
| `UNCERTAIN`     | Timeout, unexpected transport failure, or interrupted sender; delivery may have occurred                                        |
| `CANCELLED`     | Balance, contact, preference, authorization, expiry or transport changed before claiming, or the sender stopped before its turn |

The database persists organization/property/unit/lease/manager/channel scope, rendered snapshot, dispatch time/key, recipient attempts, provider name/ID, claim/acceptance/delivery/update timestamps and safe error codes. Unique organization/idempotency and preview/recipient keys prevent repeated dispatch, and an advisory lock per lease and channel lets one operation after the other decide whether it may go out. Serializable reservation retries never enclose external I/O. An atomic READY → SENDING claim permits one sender across processes. Retrying the same key may resume an unclaimed READY attempt after a crash; it revalidates state and expiry first. SENDING older than 60 seconds becomes UNCERTAIN, and READY becomes CANCELLED once its operation has rested for 60 seconds: when history or the same operation is read, or before another one goes out. Neither uncertain nor failed/accepted attempts are automatically resent.

`STALE_PREVIEW` (409) means refresh and review a new preview. Changes to the ledger (even equal totals), recipients, preferences or lease eligibility invalidate the fingerprint. `IDEMPOTENCY_KEY_REUSED` and `PREVIEW_ALREADY_DISPATCHED` require preserving the original operation/key. There is no background retry job.

What was sent before decides whether another one goes out (`src/lib/notifications/reminder-pace.ts`). It counts per lease and channel, and nothing is reserved when it is refused, so the same preview and key can be sent afterwards:

- `REMINDER_ALREADY_DISPATCHED` (409): one of the chosen people got one in the last 12 hours. Ask the manager, then send it with `again`.
- `REMINDER_UNCONFIRMED` (409): the last one to somebody chosen may have arrived. The same.
- `UNRESOLVED_DISPATCH` (409): one is still on its way, whoever it is for. Try again in a minute.
- `REMINDER_LIMIT` (429): ten in 24 hours. Those that failed or were cancelled don't count.

Other errors: 401 `AUTH_REQUIRED`; 403 `MANAGER_REQUIRED`/`INVALID_ORIGIN`; 404 lease/preview/attempt not found (also used for foreign organization IDs); 400 invalid/unknown fields or malformed JSON; 415 non-JSON mutation; 422 `NOT_OVERDUE`/`NO_ELIGIBLE_RECIPIENTS`; 503 unconfigured or unavailable service. No secrets or raw provider exception bodies are returned. A browser/network failure after Send is an unknown outcome: keep the key and consult history.

Twilio reconcile performs a read-only Message lookup by the stored SID. A signed callback can recover a missing SID after a send timeout through the attempt ID in its callback URL. SMTP acceptance remains ACCEPTED permanently because generic SMTP has no authenticated delivery-status lookup here. For uncertain SMTP, inspect the relay logs using stable Message-ID `<reminder-ATTEMPT_ID@FROM_DOMAIN>`. `MANUAL_RECONCILIATION_REQUIRED` means that nobody can be asked about this one, as with every email; the page offers **Check status** for texts only. Provider account/credential changes may require the original credentials for reconciliation.

External transmission cannot be atomic with ledger updates. State is rechecked in a serializable transaction immediately before claiming each recipient. Changes committed after that claim cannot recall an in-flight message. A database failure after provider acceptance leaves an uncertain operation; the page asks before another one follows.

## External configuration

Defaults fail closed outside explicit sandbox mode. `ROCKETRENTAL_SANDBOX=true` records mock attempts and forbids connected live providers. No recipients are contacted in sandbox. Automatic emails use the same mail server and are kept in `EmailDelivery`, not here.

For live operation, an operator must turn sandbox off, set `REMINDERS_LIVE_ENABLED=true`, and configure an existing SMTP relay or Twilio account. Email uses the shared mail server described in [Email](email.md) (`ROCKETRENTAL_SMTP_*`) unless the organization has a connection of its own. For that, and for SMS in any case, create exactly one `CONNECTED` ProviderConnection row per organization's channel: kind `EMAIL`, provider `smtp`, or kind `SMS`, provider `twilio`. Connection `settings` contains only `{ "credentialPrefix": "RR_REMINDER_ORG_EMAIL" }` (or another prefix matching `RR_REMINDER_[A-Z0-9_]+`). This follows the existing organization-scoped ProviderConnection convention. The integration screen currently has no email/SMS connection editor; provision these rows through your existing authorized server administration process. Do not put secrets in settings, source, client bundles or logs.

For prefix `RR_REMINDER_ORG_EMAIL`, supply server environment variables ending in `_SMTP_HOST`, `_SMTP_PORT` (465 or 587), `_SMTP_USER`, `_SMTP_PASSWORD`, and `_SMTP_FROM` (one bare valid email). SMTP requires TLS, normal certificate validation and authenticated credentials. Configure the relay's authorized sender/domain and its SPF/DKIM/DMARC externally. Nodemailer connection/greeting timeouts are 10 seconds, socket timeout is 20 seconds, and the attempt boundary is 25 seconds. Attachments and URL/file loading are disabled.

For prefix `RR_REMINDER_ORG_SMS`, supply `_TWILIO_ACCOUNT_SID`, `_TWILIO_AUTH_TOKEN`, `_TWILIO_FROM` (an E.164 SMS-capable sender). Use a separately configured prefix for each organization's account when required. Supply global `REMINDERS_TWILIO_CALLBACK_URL` as the exact public HTTPS URL ending `/api/webhooks/notifications/twilio`, without query/hash or credentials. The service appends `attemptId`; the SDK validates callbacks against this external URL, independent of reverse-proxy Host headers. Forward URL-encoded bodies and `X-Twilio-Signature` unchanged. Account, sender, recipient and message SID are checked before state updates. Terminal states resist replay and out-of-order updates. An authenticated 21610 opt-out failure disables that tenant's SMS reminders locally. Configure Twilio's opt-out handling, sender registration and required permissions externally. Automatic SDK request retries are disabled.

Email attempts that fail keep a safe error code: `SMTP_SIGN_IN`, `SMTP_UNREACHABLE`, `SMTP_SECURITY`, `SMTP_SENDER`, `SMTP_RECIPIENT`, `SMTP_REJECTED` or `SMTP_ERROR`; [Email](email.md) says what each one means. A connection that was never made is a definite `FAILED`; only one that broke after it is `UNCERTAIN`.

Never override a tenant's opt-out. An accepted email is not a confirmed delivery.

Store the variables above only in your private deployment environment. Environment files stay out of the committed deliverable. This task created no accounts and performed no live sends. Configuration enables the real adapters; deployment credentials and deliverability remain external setup requirements.

Official references checked during implementation:

- [Nodemailer SMTP transport](https://nodemailer.com/smtp) and [message result fields](https://nodemailer.com/)
- [Twilio Message resource and status values](https://www.twilio.com/docs/messaging/api/message-resource)
- [Twilio status callbacks](https://www.twilio.com/docs/messaging/guides/outbound-message-status-in-status-callbacks) and [request validation](https://www.twilio.com/docs/usage/security#validating-requests)

## Verification

Run against an isolated migrated PostgreSQL database, using only synthetic fixtures and injected/mock transports:

```powershell
$env:RUN_DB_INTEGRATION='1'
node node_modules/vitest/vitest.mjs run tests/notifications tests/ledger tests/auth/actions.test.ts tests/auth/recovery.test.ts tests/auth/recovery-outbox.test.ts
npm.cmd run typecheck
node node_modules/prisma/build/index.js validate
```

The database tests create uniquely named organizations and remove their fixtures. Do not point integration tests at production. They cover partial balances, arrears/fees/future charges, two tenants and leases, isolation/roles, contact preferences, stale previews, concurrent/repeated sends, failure/uncertain recovery, restart history, and provider reconciliation. Unit contract checks intercept SMTP/Twilio calls and validate signed callbacks without network delivery.
