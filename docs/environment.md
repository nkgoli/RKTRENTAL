# Environment configuration

Create `.env` from the block below for a local installation. The database URL
uses only the credentials of the bundled local PostgreSQL instance. Replace it
when connecting to another database. Leave optional provider keys empty until
you have test credentials; keep real secrets in your deployment secret store.

```dotenv
# Connection to the bundled local PostgreSQL database; replace for external DBs. One on another
# computer needs &sslmode=verify-full at the end: see docs/deployment.md.
DATABASE_URL="postgresql://rocketrental:rocketrental@localhost:5432/rocketrental?schema=public"
# Port used by the bundled local PostgreSQL server; keep it aligned with DATABASE_URL.
ROCKETRENTAL_DB_PORT=5432
# Optional persistent directory for embedded Postgres (default: prisma/.local-postgres).
# ROCKETRENTAL_DB_DIR=prisma/.local-postgres
# HTTP port for the Next.js server.
PORT=3000
# Local-only cookie-signing placeholder; generate a unique long secret for deployment.
ROCKETRENTAL_AUTH_SECRET="local-dev-only-secret-not-for-production-0123456789"
# Enables built-in mock providers and signing in local demos.
ROCKETRENTAL_SANDBOX=true
# Allows session cookies over local HTTP; use true when serving over HTTPS.
ROCKETRENTAL_AUTH_COOKIE_SECURE=false
# Address people open the app at (https, no path). Links in emails start with it.
# Empty in a sandbox: the address in use.
ROCKETRENTAL_APP_URL=
# Address of the links to apply (https, no path), and a secret of 32 characters or more that they are
# kept with. A sandbox needs neither.
APPLICATIONS_PUBLIC_ORIGIN=
APPLICATIONS_INVITATION_SECRET=
# Set true, with ROCKETRENTAL_SANDBOX=false, to really send email and texts.
REMINDERS_LIVE_ENABLED=
# Mail server: port 587 or 465, encrypted. FROM is one address it may send from.
ROCKETRENTAL_SMTP_HOST=
ROCKETRENTAL_SMTP_PORT=587
ROCKETRENTAL_SMTP_USER=
ROCKETRENTAL_SMTP_PASSWORD=
ROCKETRENTAL_SMTP_FROM=
# Whether landlords can open an account of their own at /sign-up. They can in a sandbox, unless this
# is closed. In live use set it to open; email has to work for it.
ROCKETRENTAL_SIGN_UP=
# What they agree to then: https addresses of your terms of use and your privacy policy.
ROCKETRENTAL_TERMS_URL=
ROCKETRENTAL_PRIVACY_URL=
# Set to 1 only when intentionally seeding demo passwords outside development.
SEED_DEMO_PASSWORDS=
# Stripe key for rent paid online: sk_test_... in a sandbox, sk_live_... for real money. Without one,
# tenants of a sandbox make test payments. See docs/payments/stripe.md.
STRIPE_SECRET_KEY=
# Printed once by: npm run stripe:webhook -- https://rent.example.com
STRIPE_WEBHOOK_SECRET=
# Local mock webhook signing placeholder; replace it if using that endpoint.
MOCK_WEBHOOK_SECRET="dev-webhook-secret"
# Optional TransUnion credential reference; the current adapter remains mocked.
TRANSUNION_API_KEY=
# Optional Checkr credential reference; the current adapter remains mocked.
CHECKR_API_KEY=
# Optional RentRange credential reference; the current adapter remains mocked.
RENTRANGE_API_KEY=
# Optional Rentometer credential reference; the current adapter remains mocked.
RENTOMETER_API_KEY=
# Storage driver: local files by default, or s3 for a configured S3-compatible bucket.
STORAGE_DRIVER=local
# Local file storage directory when STORAGE_DRIVER is local.
STORAGE_LOCAL_DIR=.data/storage
# Optional S3-compatible endpoint; leave empty for the default AWS endpoint.
S3_ENDPOINT=
# S3 bucket name; required when STORAGE_DRIVER is s3.
S3_BUCKET=
# S3 region; change to match the configured bucket.
S3_REGION=us-east-1
# S3 access key ID; required for S3 storage and supplied by your secret store.
S3_ACCESS_KEY_ID=
# S3 secret access key; required for S3 storage and supplied by your secret store.
S3_SECRET_ACCESS_KEY=
# Set true for S3-compatible services that require path-style URLs.
S3_FORCE_PATH_STYLE=
# Maximum PHOTO files per property (default 20); documents are not limited.
PHOTO_LIMIT_PER_PROPERTY=20
# Maximum PHOTO files per unit (default 10); documents are not limited.
PHOTO_LIMIT_PER_UNIT=10
```

For the email settings, a test email and what to check when one fails, see
[Email](notifications/email.md).

Photo uploads (`PHOTO` kind) are limited to `PHOTO_LIMIT_PER_PROPERTY` photos
per property (default 20) and `PHOTO_LIMIT_PER_UNIT` photos per unit
(default 10). Uploads past the limit are rejected with a 400 error naming the
limit. Documents and other non-photo kinds are not limited, and neither are
photos attached to a lease.

`npm run preview` and `npm run test:e2e` supply their own local sandbox and
HTTP cookie settings, so those commands can run without creating `.env`.
When `DATABASE_URL` is unset, `npm run test:e2e` starts a fresh database in a
throwaway directory. With `DATABASE_URL` set, it refuses to start unless
`E2E_THROWAWAY_DATABASE=1` says that nothing in that database is needed: the
tests add, change and leave data in it. `E2E_SERVER=built` runs them against the
finished production build instead of the dev server.

The S3 adapter also accepts `AWS_S3_BUCKET`, `AWS_REGION`,
`AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` as fallbacks for the matching
`S3_*` settings. For test runs, `RUN_DB_INTEGRATION=1` opts the PostgreSQL
integration tests into `npm test` after `npm run db:migrate` and `npm run
db:seed`; use a database that can be thrown away. `.github/workflows/ci.yml`
shows the other switches. Only the loan examples have one more, `RUN_ROI_DEMO_DB`:
see `docs/analysis/fictional-roi-examples.md`.

`ROCKETRENTAL_DEMO_MANAGER_PASSWORD` and `ROCKETRENTAL_DEMO_TENANT_PASSWORD`
override the passwords used by browser tests when testing a custom seed.
