# Deployment

RocketRental is a single Next.js app backed by PostgreSQL. The production
Docker image at the repo root is the supported deployment unit; any host that
runs OCI containers and can reach a Postgres 16 database can serve it.

## Build and run with Docker

```bash
# create .env from the block in docs/environment.md; replace local placeholders
docker build -t rocketrental:1.0.0 .
docker run --env-file .env -p 3000:3000 rocketrental:1.0.0
```

The image is multi-stage (`deps` -> `builder` -> `runner`, Node 22 Alpine,
non-root `nextjs` user). On start, `scripts/docker-entrypoint.sh` runs
`prisma migrate deploy` and then `next start -H 0.0.0.0 -p $PORT`
(`PORT` defaults to 3000). If you run the app without the entrypoint, apply
migrations as a separate release step instead:

```bash
node node_modules/prisma/build/index.js migrate deploy
```

Do not run `npm run db:seed` against production; the seed creates demo data.
It only writes demo passwords outside development when `SEED_DEMO_PASSWORDS=1`
is set deliberately — leave it unset in production.

## Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | yes | Postgres connection string, e.g. `postgresql://user:pass@host:5432/rocketrental?schema=public` |
| `ROCKETRENTAL_AUTH_SECRET` | yes | Long random secret that signs session cookies |
| `PORT` | no | HTTP port (default 3000) |
| `ROCKETRENTAL_APP_URL` | for email and Stripe | Public `https` address of the app; links in emails start with it, and people come back to it from Stripe's pages |
| `REMINDERS_LIVE_ENABLED` | for email | `true` to really send email and texts |
| `ROCKETRENTAL_SMTP_HOST`, `_PORT`, `_USER`, `_PASSWORD`, `_FROM` | for email | Mail server; see [Email](notifications/email.md) |
| `ROCKETRENTAL_SIGN_UP` | no | `open` lets landlords open an account of their own at `/sign-up`; email has to work for it. Without it they can't |
| `ROCKETRENTAL_TERMS_URL`, `ROCKETRENTAL_PRIVACY_URL` | with sign-up | `https` addresses of your terms of use and privacy policy; the sign-up form links to them |
| `STRIPE_SECRET_KEY` | for rent online | Stripe key: `sk_test_...` in a sandbox, `sk_live_...` for real money; see [Rent through Stripe](payments/stripe.md) |
| `STRIPE_WEBHOOK_SECRET` | with Stripe | Verifies `POST /api/webhooks/stripe`; `npm run stripe:webhook` prints it |
| `MOCK_WEBHOOK_SECRET` | dev/e2e only | Verifies `POST /api/webhooks/mock`; that endpoint is disabled in production |
| `STORAGE_DRIVER` | no | `local` or `s3` (default: `s3` when `S3_BUCKET` is set, else `local`) |
| `STORAGE_LOCAL_DIR` | no | Directory for `local` storage (default `.data/storage`) |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION` | for S3 | S3-compatible endpoint, bucket, region (`AWS_*` fallbacks accepted) |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | for S3 | Storage credentials from your secret store |
| `S3_FORCE_PATH_STYLE` | no | `true` for MinIO-style path addressing |
| `ROCKETRENTAL_DB_PORT` | local only | Port of the embedded Postgres used by `db:local`/`preview` |
| `SEED_DEMO_PASSWORDS` | no | Leave unset in production (see above) |

`TRANSUNION_API_KEY`, `CHECKR_API_KEY`, `RENTRANGE_API_KEY` and
`RENTOMETER_API_KEY` appear in Settings > Integrations as credential
references; those providers currently run through the sandbox adapters below.

## Postgres

Any PostgreSQL 16 works: a managed instance, a container, or the bundled
`docker compose up -d db` service for small deployments. The app only needs a
database it can create tables in. Migrations live in `prisma/migrations/` and
are applied with `prisma migrate deploy`; there is no destructive step. Back
up the database before each release and restore-test the backup periodically.

If the database is on another computer, add `sslmode=verify-full` to
`DATABASE_URL`. The app then encrypts what it sends there and checks the
server's certificate. Some providers sign their certificates themselves: add
the file with theirs, `&sslrootcert=/path/to/ca.pem`. `sslmode=no-verify`
encrypts without checking. Without `sslmode` nothing is encrypted, and the
server says so when it starts.

The address can also say how many connections the app may open and how many
seconds it waits for a free one: `connection_limit=10&pool_timeout=10`, which is
what it does by itself.

For local development you can skip external Postgres entirely: `npm run
db:local` runs an embedded Postgres whose data persists in
`prisma/.local-postgres/`. The preview launcher applies pending migrations to
it on every start; `npm run db:reset` deletes it (and refuses to run while
`DATABASE_URL` points at an external database).

## File storage (S3-compatible)

Uploaded documents and photos go through the storage adapter in
`src/lib/storage`. Set `STORAGE_DRIVER=s3` with an endpoint, bucket and
credentials to use AWS S3 or any S3-compatible store such as MinIO
(`S3_ENDPOINT=http://minio:9000`, `S3_FORCE_PATH_STYLE=true`). Create the
bucket beforehand and scope the credentials to that bucket only. With the
`local` driver, files live under `STORAGE_LOCAL_DIR` on the container/host
disk — put it on a persistent volume, or prefer S3 for multi-instance hosts.
Nobody reads them there: the app hands out a file to whoever may see it. A
company's logo is for everybody, at `/logo/<id>.png`, because it is in emails.

## Providers: sandbox vs live

Payments, screening, rent comps and email are provider-backed, and the
default everywhere is **sandbox**:

- **Payments** — test payments by default, with cards and bank accounts to
  practice with. With a Stripe key, each landlord sets up an account of their
  own under **Payments → Payment settings**, and rent goes straight there. A
  sandbox takes test keys only, so it cannot move real money. Real money needs
  `ROCKETRENTAL_SANDBOX=false`, a live key and the webhook below;
  [Rent through Stripe](payments/stripe.md) has the steps.
- **Screening** (TransUnion SmartMove, Checkr) and **rent comps** (RentRange,
  Rentometer) — mock adapters return deterministic sandbox results; the API
  keys above are recorded as credential references under **Connected services**
  until live adapters are wired in.
- **Email** — a sandbox keeps each message in the notification outbox
  (`EmailDelivery`) and sends nothing. With a mail server set up, login
  invites, leases to sign, signed leases and password resets are really
  sent, and so are the automatic emails a manager turns on. The server
  sends those itself once an hour, so it has to keep running; see
  [Email](notifications/email.md).

Before enabling any live provider, review its adapter, move the real keys
into your secret store (never into committed documentation or an image layer), and
re-test charges, payouts and screening in its sandbox mode first.

## Webhooks

Payment and screening providers call back `POST /api/webhooks/<provider>`:

- `POST /api/webhooks/stripe` with the `stripe-signature` header, verified
  against `STRIPE_WEBHOOK_SECRET`. `npm run stripe:webhook -- https://<your app>`
  tells Stripe the address and which events to send, all of them from the
  landlords' connected accounts, and prints the secret. An event only says what
  to look at: the server asks Stripe how it stands now, so a delivery that comes
  twice, late or in another order changes nothing. Stripe's dashboard shows
  failed deliveries.
- `POST /api/webhooks/mock` with the `x-mock-signature` header, verified
  against `MOCK_WEBHOOK_SECRET`; returns 404 in production. A replayed event ID
  is acknowledged as a duplicate instead of being applied twice, and events for
  organizations without a connected provider are rejected.

Signatures are HMAC-SHA256 over `<timestamp>.<body>` with a five-minute
tolerance.

If the provider's answer to a payment gets lost, or its message about one never
arrives, the server asks for it once an hour: about every request that has had no
answer for two minutes, and about every payment that is still open after two days.
It asks with the same key, so nobody is charged twice. The practice bank in a
sandbox has the money after two days. The same round adds the late fees of
landlords who turned on **Automatic late fees**, enters the costs and the other
income that **repeat** and, from 15:00 UTC on, takes the rent that tenants pay
by **autopay**. It needs a server that keeps running. Rent that autopay missed
is made up for within five days; after that it is left to the tenant, who is
told. Where the host stops the app between requests, call
`POST /api/notifications/run` once a day, signed in as a manager.

## Operations checklist

1. Set `DATABASE_URL` and a unique `ROCKETRENTAL_AUTH_SECRET`; keep all
   provider keys in sandbox/test mode until go-live review. For rent online,
   go through **Try it** in [Rent through Stripe](payments/stripe.md) first.
2. Run migrations (automatic in the Docker entrypoint).
3. Serve over HTTPS behind your proxy; the app trusts its session cookie
   (`rr_session`). The only other cookie, `rr_zone`, has the time zone of the
   browser, for the dates on pages and letters. Let the proxy pass requests of
   up to 130 MB (`client_max_body_size` in nginx): a repair report can come with
   five photos of 25 MB.
4. Persist `STORAGE_LOCAL_DIR` or use S3 storage.
5. Watch **Connected services** and Stripe's dashboard for failed webhooks after
   deploy.
