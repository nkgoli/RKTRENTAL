# Lease review, individual signatures and documents

## One document

A lease is one document from the first draft to the signed PDF. The editor, the signing
page, the lease page and the PDF print the same page: the parties, home and term, rent and
charges, numbered terms, house rules, disclosures, addendums and signatures. A sent lease is
always read from the copy frozen when it was sent (`src/lib/esign/agreement-document.ts`),
never from a live template. Leases sent before this page existed print everything they
recorded, including ticked options and free text.

## Sending

"Send to sign" lists what is missing while a blank is empty or two terms contradict each
other. After that it shows who signs, what is charged, the files that are signed with the
lease, and amounts past the state's limits. The landlord's signer is the property's owner,
who can be chosen or added right there; a tenant without an account gets one. "Send" starts
the lease and sends it; "Start without sending" only starts it, and the lease page can send
it later. Everyone who has to sign is emailed, see [email](../notifications/email.md). The
editor and the lease page say what became of each email and give a link to share when one is
missing.

A lease nobody has fully signed or paid on can be taken back with "Edit lease". That retires
the sent version, so everyone signs the new one. "Take back" under ⋯ only retires the version
(`takeBack` in `src/lib/leases/paper.ts`); the lease runs on. The lease page says that a lease
changed after it was sent only where it no longer reads like the version that was sent last
(`sentCopyMatches`), so not after a "Take back".

## Signing by hand

`/leases/{leaseId}/print` is the lease as it reads now, with a line for each signature and its
date in the place of the signing record (`buildLeaseToSign` in `src/lib/esign/pdf.ts`). It is
drawn when it is asked for and never stored. What a draft lacks is left blank.

"Signed on paper" (`signedOnPaper`) takes the day and the scanned pages. It starts a draft,
retires a version that is out for signature, and sets `SIGNED_ELSEWHERE`. "Not signed" undoes it
for a lease that has its wording here. An uploaded lease has none: its page shows its files
(`LeasePapers`). A PDF is shown in a frame, so `/api/files/{id}/preview` is the one address that
the app itself may frame (`next.config.ts`).

## Changed after it was signed

"Edit terms" on the lease page changes a lease that everyone has signed in the app, too. Whoever
does it says what becomes of the signatures:

- "Agreed in writing" keeps them. The signed version stays what it is, wording and PDF included, and
  the lease page says "When signed: …" beside what is another thing now.
- "Sign again" retires the version. The lease says what is new, and can be sent.

The same is asked when somebody is added to a signed lease, moves out of it or is removed, unless the
version names exactly those who are on it then (`staleFor` in `src/lib/leases/people-fields.ts`), and
when the lease goes to another home than the version names (`signingOf` in `src/lib/leases/home.ts`).
The next lease then says the new home and its landlord (`movedHome` in `src/lib/lease-create/start.ts`).

By itself the database retires a version as soon as a term of its lease or one of its tenants changes
(`invalidate_lease_terms`, `invalidate_lease_parties_or_draft`). `keepSignatures` in `src/lib/leases/terms.ts` holds that back for one
transaction, with the setting `rocketrental.keep_signatures`. A planned rent uses it on the day it
begins, as both sides knew of it. A version that is still out to be signed is retired by then, because
it names the rent of the day before.

## Signing

People sign at `/sign/leases/{leaseId}`. Owners land at `/sign`, which lists the agreements
of their own properties. General manager pages stay unavailable to owners. A manager can
open the page to look, and can sign only when that account is the designated owner. There is
no signer selector and no client-supplied party ID.

A signer types their full name and phone and checks the exact stored consent wording. The
typed name appears on the signature line as it is typed. Their account email is shown and
cannot be changed here, because the service requires it to match the designated account.

Each signature is listed separately with its time. A version that changed after it was sent
disables the form until the signer loads the new one. A network failure keeps what was
typed. The page checks a pending agreement every 15 seconds while it is visible.

[House rules](../ux/places.md#house-rules) stand below the signatures, to be read. They are not in the version
that is signed, so they can change later without another signature. Whoever signs has read those that
were there by then (`isUntold` in `src/lib/rules/counts.ts`) and isn't emailed about them.

`SIGNED` and the stored PDF are separate results. A PDF that is still being prepared, or
that failed, keeps every signature and never asks for them again. Only `ARCHIVED` with a
document ID shows the PDF links. Opening the page only reads
(`readSigningAgreement`); the status check also retries a PDF that is due
(`getSigningAgreement`).

What somebody has signed stays open to them for good. A tenant who moved out while the others
stayed reads the version they signed, with its PDF and its addendums, and nothing that came after
it (`signedBy` in `src/lib/auth/policy.ts`). Somebody who moved in later reads what the others have
signed, and signs only a version that names them.

The tenant portal's Lease tab lists current, upcoming and previous leases, each with its own
files. Files marked Addendum when a lease is sent are part of the agreement; other files are
not.

An addendum that was sent keeps its name, its type and its place, and can't be deleted. **Leave out of
the lease**, under **⋯** beside it or in the lease editor, keeps it out of the next version
(`Document.leftOutAt`). A copy that is out for signature no longer matches then and has to be sent
again, and tenants don't find the file on their lease any more. While everyone's signatures stand
under it, it stays in. Whoever has signed a version with it can still open it.

## Verification observed on 2026-10-21

This records the first version of these screens. Names and file paths are from that date.

- `npm.cmd test -- --reporter=dot`: **171 files passed, 13 skipped; 1,125 tests
  passed, 77 skipped**. The default suite gates database integration tests.
- With `RUN_DB_INTEGRATION=1`, `tests/db/individual-signing.test.ts` and
  `tests/db/lease-archive.test.ts`: **23 tests passed** against the disposable
  PostgreSQL cluster. Includes actual account permissions, conflicting/replayed
  signatures, term changes, process persistence, storage faults and renewal history.
- `tests/lease-signing/signing-panel.test.tsx`: **10 tests passed**, included in
  the full-suite total. Covers observer restrictions, validation/focus, readonly
  account email, envelope merging, reload/stale states, document processing/failure,
  verified document links, full wording and separate addendums.
- `npm.cmd run typecheck`: passed. `npm.cmd run build`: passed, including Next's
  lint/type validation. `git diff --check`: passed.

Configured Playwright used a local production server on port 3238 because no
Managed Preview session existed. All records and accounts were synthetic; no real
tenant messages or signatures were produced. Browser transport resets were
recovered by reading saved state before continuing.

The new lease was resumed in Create lease at Review & send and activated there.
The owner signed first, then Tenant one, then Tenant two. A second draft was
resumed from the original lease's Renew lease action, sent from the renewal Review
& send screen, then signed by Tenant one, Tenant two, and the owner last. Each party
returned through their own login and reloaded after signing. For each lease the
database audit found **three independent consented signatures, one final PDF,
one separate addendum and ARCHIVED status**. Repeated reads did not create another
PDF. Both leases stayed ACTIVE, preserving the pre-existing activation/billing
behavior.

Browser checks also observed:

- 1280px and 390px Review & send, signing, waiting/completed and document screens;
  checked phone pages had no horizontal overflow.
- Blank inputs produce inline errors and focus the alert; keyboard Space checks
  consent. The account email is read-only.
- A browser-intercepted stale hash was sent to the real signing endpoint, which
  returned 409; the UI disabled submission, then recovered after Check status and
  fresh consent. No signature was stored for the rejected request.
- Managers outside the roster have no signing form. An unrelated owner received
  404 for signing, 403 for the addendum file, and a role redirect from `/leases`.
- New-lease preview opened in a PDF tab and returned `application/pdf` with `%PDF-`
  bytes. Both final PDFs downloaded with the versioned filename. Renewal preview
  returned 200 with 371,537 bytes. Tenant Documents showed the separate addendum;
  returning to the prior lease still showed its PDF and pet addendum. Manager
  Documents showed two final PDFs in separate lease groups and both addendums.

## Retained evidence and reproduction

Evidence stays in this Task's retained checkout, outside Git:
`C:/Users/nkgol/RocketRental/.orchestra/workspaces/@446vdd41tedyd7utltb/repository`.
The submission names individual screenshot paths. Representative files:

- `signing-new-review-1280.png`, `.playwright-mcp/signing-new-review-390.png`
- `.playwright-mcp/signing-renewal-review-1280.png`, `.playwright-mcp/signing-renewal-review-390.png`
- `.playwright-mcp/signing-new-owner-1280.png`, `.playwright-mcp/signing-new-owner-signed-390.png`
- `.playwright-mcp/signing-new-tenant-one-1280.png`, `.playwright-mcp/signing-new-tenant-two-390.png`
- `.playwright-mcp/signing-renewal-one-390.png`, `.playwright-mcp/signing-renewal-two-1280.png`, `.playwright-mcp/signing-renewal-owner-390.png`
- `.playwright-mcp/signing-validation-390.png`, `.playwright-mcp/signing-stale-version-390.png`
- `.playwright-mcp/signing-new-completed-1280.png`, `.playwright-mcp/signing-renewal-completed-390.png`
- `.playwright-mcp/signing-renewal-tenant-documents-390.png`, `.playwright-mcp/signing-manager-documents-1280.png`
- `.playwright-mcp/signing-new-pdf-preview.png`

The disposable UTF8 `signing_ui` database uses port 55480 and the cluster at
`tests/lease-signing/node_modules/postgres`. Storage is in the adjacent `storage`
directory. `fixture.ts` verifies `SHOW data_directory` before writing; `database`
creates only the UTF8 fixture database, the default command creates the synthetic
new-lease draft, `renewal <leaseId>` creates its renewal draft, and `audit` reads
agreement/party/file counts. Run it with `node --import ./prisma/os-userinfo.mjs
--import tsx tests/lease-signing/fixture.ts <command>` and the disposable
`DATABASE_URL`/`STORAGE_LOCAL_DIR`. Apply migrations before seeding. The retained
`new.json`, `renewal.json`, `audit.json`, `full-suite.log`, `database-check.log` and
`build.log` are under `tests/lease-signing/node_modules/`.

## Deployment requirements

Apply the individual-signing and signed-archive migrations, generate Prisma, retain
the archival fonts and configure durable file storage. Each property must have an
owner, added under People → Owners, and each tenant an email. Signers are emailed once
[email](../notifications/email.md) is set up; until then, share the signing page link
with people who already have a login. A configured authenticated notification
job is still required for archival recovery when nobody is browsing; status reads
retry due work while a party visits. See [signing service](individual-signing.md)
and [archival service](signed-archive.md). No Preview was published, deployment made
or remote push requested by this Task.
