# RocketRental experience review

The live tree has 51 page entries. This review uses the current app for coverage and reconciles the October review in this folder with the RocketRental mind map r4, Redisgn r172, RocketRental r337 and saved lease builder, wording, people, attachments and signing flows. The saved designs are unchanged.

## Direction

Use cobalt for actions, active navigation and collected rent. Pair the deep blue illustrated header with sky blue highlights for rent and account entry. Green signals success, amber flags warnings and red marks overdue items and errors. Keep operational pages light with one primary action, compact controls, muted context and clear status text. Shared tokens in `src/styles/globals.css`, shell controls in `src/styles/redisgn.css` and local Inter and Outfit fonts carry through the app. `ManagerShell` and `PageFinder` expose destinations without querying customer records. The mobile tab bar, tenant portal navigation and focused lease builder remain separate.

## Coverage

Each row includes the review outcome. The last column records browser actions on disposable local data. Opening a screen does not imply every control was used. Braces group sibling routes. The grouped property tabs follow `/properties/[id]`.

| Role and route | Changes and retained features | Browser exercise |
| --- | --- | --- |
| Public and account · `/`, `/sign-in`, `/sign-out` | Shared mark and illustration, local fonts, larger actions. Kept role routing, password reveal, pending/error handling, account and sign-out confirmation. Admin fallback goes to sign-out. | Root routing, empty-submit focus, manager, tenant and owner login, Escape and logout. No admin login. |
| Account · `/recover`, `/recover/[token]` | Same header. Kept reset request, validation, expired/used link recovery and reset confirmation to preserve privacy. | Forgot password and invalid token. No email or live reset. |
| Applicant · `/apply/[token]` | Branded form with fixed invitation email, private draft and explicit submission confirmation separate from screening. | Opened generated local link, saved draft and submitted. Checked invalid state. |
| Owner, tenant and authorized manager · `/sign`, `/sign/leases/[id]` | Unified signing palette and legible agreement width, return link for tenants. Kept signer roster, version and consent, status refresh, separate attachments and archive. | Manager read-only view, synthetic tenant and owner signed separately. Reload showed both signatures and archived PDF. Owner denied manager dashboard. |
| Manager · `/dashboard`, `/more` | Rent hero links to rent roll. Scheduled rent without posted balances now calls for review. Occupancy, renewals, urgent work, activity, chart ranges and monthly data retained. Desktop rail fits and exposes reminders. The Sections tab lists tools and explains integrations. | Home, Sections, add shortcut, page search, no results, arrow key and Escape focus return. |
| Manager · `/properties`, `/properties/new`, `/properties/[id]/edit` | Retained grid/list, search, filters, owners, archive and restore confirmations. Optional ROI folds on create. Inputs remain mounted. Sticky actions clear phone tabs and corrected unit counts clear the error. | Blank form, correction, create and edit with persisted rename. Archive and restore inspected. |
| Manager · `/properties/[id]`, `/properties/[id]/units/[unitId]`, `/properties/[id]/listing` | Two compact lines of workspace links at 390px. Retain unit selector, timeline, vacancy, facts, edit/add unit, single-family listing, pricing and listing controls. | Opened property, unit and listing. Followed unit payments link. No listing publication. |
| Manager · property `/{applications,leases,payments,returns,maintenance,media,documents}` | Retain property and unit scope, invitation entry, leases, charges and payments, returns, repair board, photo and document management. Legacy Documents entry redirects. | Opened each destination and verified scoped ledger after payment. No refund, payout or removal. |
| Manager · `/tenants`, `/tenants/[id]` | Directory-first and status views use shared shell. Kept filters, contact editing, move history, lease actions, setup, payment history, documents and approved applicant promotion. | Directory, status and person detail. No move or identity change. |
| Manager · `/applications`, `/applications/send`, `/applications/invitations`, `/applications/invitations/[id]` | One Send action on portfolio review. Invitation history remains accessible even with no open links. Embedded panels keep scoped Send. Kept list filters, consent, reports, reasons, decisions, promotion and link renew/copy safeguards. | Created invitation preview, reviewed submitted applicant awaiting consent with screening disabled. No sends, screening, decision or promotion. |
| Manager · `/leases`, `/leases/[id]` | Higher contrast cents. Keep term filters, draft deletion confirmation, agreement, renew/terminate, documents, payments and activity tabs. | Active, drafts, detail and resume. No termination or deletion. |
| Manager · `/leases/new`, `/leases/templates`, `/leases/templates/[id]` | Builder disables covered mobile navigation. Retain picker, draft recovery, step validation, summary, template sections, versions, menu, save and reset. | Picked unit, term, rent/deposit, tenant, options, clauses, rules, disclosures, attachments, lessor, review and activation. Saved and resumed. Template list and new editor opened. |
| Manager · `/payments`, `/leases/[id]/ledger` | Shared summary and controls. Keep rent roll, filters, scope/term, charges, payments, activity, record/allocate, late fees, refunds, confirmation and owner payout safeguards. | Opened rent roll, recorded $50 in sandbox and verified ledger balance and tenant outcome. |
| Manager · `/maintenance`, `/maintenance/new`, `/maintenance/[id]/edit` | Keep status/date filters, board and history, unit, vendor, priority, photo, comments and activity. Shared form focus and actions. | Created a local request, changed priority and checked the activity log. |
| Manager · `/documents` | Shared controls and dialog. Keep search/type/sort/scope, restricted indicators, previews, immediate uploads and downloads with server checks. | Uploaded a generated inspection PDF to a sandbox property, filtered and downloaded it. |
| Manager · `/returns`, `/roi-analysis` | Shared chart palette, typography and controls. Keep period and scope filters, expenses, exports, missing inputs, actuals, projections, financing, What if, save revisions, scenarios, charts, benchmarks and comparisons. | Portfolio view, chooser, missing assumptions, populated demo inputs, actual vs projected, benchmarks, compare and equity chart. No browser save or export. |
| Manager · `/rent-analysis`, `/rent-comps` | Retain property/unit selection, filters, confidence, nearby listings, pricing comparisons and legacy redirect to unit listing. | Chose vacant unit and checked six demo comps. No rent change. |
| Manager · `/integrations`, `/notifications` | Direct desktop access to payment reminders. Retain payment, screening and comps provider setup, disconnect confirmation, autosave feedback, eligibility, channel preview and history. | Opened both. No live setup, provider changes or messages. |
| Tenant · `/home`, `/lease` | Illustrated balance and quick actions, branded desktop navigation. Distinguish a lease on file from the current term. Keep renewals, move-out, activity, announcements, photos, signing and private files. | Tenant Home, lease, dates, amount update and account controls. |
| Tenant · `/pay` | Past grace dates use past tense. Preserve amount, fees, mock methods, pending, confirmation, save method, autopay and receipts. | Cancelled bank confirmation, verified focus return, confirmed $100 plus $2.90 mock card fee and checked $1,700 remaining. No autopay change. |
| Tenant · `/repairs` | Render and submit use the same current-term eligibility. Keep history, comments, entry permission, urgency and photos. | Blank validation focused description. In-term request sent and appeared in history. Out-of-term view kept prior request and offered help. |
| Shared · `/ui`, loading, errors, missing pages and role notices | Shared card/field, table, dialog, badge, toast and focus styles. Keep retry and home links, skeletons, no results and validation recovery. | UI kit, loading during navigation, missing signing record, invalid links, validation, confirmations and success feedback. No forced production failure. |

The mind map’s owners use agreement access and manager-run payout views. Vendors are assigned from maintenance. There is no separate vendor, support, registration or onboarding page. First-property setup, tenant promotion, invitations and provider setup are the current onboarding paths. API and result handlers support these pages. No new role or service was introduced.


## What changed in use

- On Home the old rail hid destinations on shorter desktops and an empty charge list could say “All paid up” with scheduled rent uncollected. The new rail fits a 720px-high desktop, and that state now points to the rent roll. The forecast and ledger still use their own data.
- On a phone the property form competed with the tab bar, and the builder let focus move behind it. Form actions now sit above the tabs. The builder makes the underlying navigation inert. The app bar keeps its height while data loads.
- Outside a lease term the repair form used to accept input before rejecting the request. The page now explains the date restriction before entry and preserves request history. The service still rechecks permissions on submit.

## Private review and page search

Managed Preview could not start the private Node runtime. Orchestra reported `DELIVERY_PREVIEW_STRONG_ISOLATION_UNAVAILABLE` at generation 135. There is no READY link. The previous temporary server is retired. The steps below start the production build on loopback with a new embedded PostgreSQL database, local file storage and sandbox providers. No public deployment, live services, transactions or outbound messages were used.

### Reopen the demo on Windows

Use Node 22+ (tested on 22.23.1) and two fresh PowerShell windows in a clean checkout without a local `.env`, database overrides or provider credentials. Both ports below must be free. Prepare the checkout once per revision in the first window. The review used cached npm packages and Prisma engines. Omit `--offline` on a machine without a populated npm cache.

```powershell
npm.cmd ci --offline --ignore-scripts --no-audit --no-fund
npm.cmd ci --prefix prisma --offline --ignore-scripts --no-audit --no-fund
npm.cmd run build
```

For each new demo, run this in the first window and wait for “Local PostgreSQL ready”. Stop if startup fails so the next commands cannot target another database.

```powershell
$env:ROCKETRENTAL_DB_PORT = '55527'
$env:ROCKETRENTAL_DB_DIR = Join-Path $env:TEMP ("rr-pg-" + [guid]::NewGuid().ToString('N'))
node --import ./prisma/os-userinfo.mjs scripts/embedded-postgres.mjs
```

In the second window, apply the migrations, seed the demo accounts and start Next.js. Keep both windows open during review.

```powershell
$env:DATABASE_URL = (node --env-file=env.example -p "process.env.DATABASE_URL").Replace('localhost:5432','127.0.0.1:55527')
if ($env:DATABASE_URL -notmatch '@127\.0\.0\.1:55527/rocketrental\?schema=public$') { throw 'Unexpected fixture' }
$env:ROCKETRENTAL_SANDBOX = 'true'
$env:ROCKETRENTAL_AUTH_COOKIE_SECURE = 'false'
$env:ROCKETRENTAL_AUTH_SECRET = node -p "require('crypto').randomBytes(48).toString('hex')"
$env:STORAGE_DRIVER = 'local'
$env:STORAGE_LOCAL_DIR = Join-Path $env:TEMP ("rr-files-" + [guid]::NewGuid().ToString('N'))
$env:NEXT_TELEMETRY_DISABLED = '1'
npm.cmd run db:migrate
if ($LASTEXITCODE) { throw 'Migration failed' }
node --import ./prisma/os-userinfo.mjs --import tsx prisma/seed.ts
if ($LASTEXITCODE) { throw 'Demo seed failed' }
npm.cmd run start -- -H 127.0.0.1 -p 32257
```

Open `/sign-in` on `127.0.0.1` port `32257` over HTTP. Use the [README manager demo account](../../README.md#demo-accounts-dev-only). Stop Next.js with Ctrl+C, then enter `q` in the database window. Each new run creates fresh temporary directories and leaves earlier demo data untouched.

### Finder checks

Use **Find a page** in the sidebar or the search icon in the phone header. The examples now wrap below the input. Matching uses only local destination names, paths, titles and aliases. The first result opens with Enter. Down Arrow focuses it, Tab advances and Escape returns focus to the opener.

| Search | Destinations in order |
| --- | --- |
| repair, repairs | Maintenance, New repair request |
| open repairs | Maintenance |
| rent roll, open rent roll, check rent roll | Payments |
| tenants | People (Tenant directory) |
| templates | Lease templates |

- The manager shell passed 32 tests, including matching, uniqueness, keyboard activation, no results and focus return. Production build, TypeScript, scoped ESLint and Prettier passed. The existing Prisma configuration, lockfile and template CSS warnings remain.
- Bundled Playwright verified the build ID and opened all five destinations at 1280×800 and 390×844. At 320px, the old placeholder clipped “repairs”. The revised hint fits, no-result searches stay in the dialog, and typing issued no requests.
- Lighthouse snapshots of the open finder scored 100 across all four categories for desktop “repairs” and mobile “rent roll”. Home navigation scored 100 for accessibility, best practices and SEO at both sizes. Agentic browsing scored 100 desktop and 96 mobile, with a mobile Lighthouse layout shift of 0.092. Separate reload traces measured zero shift and largest contentful paint of 132ms desktop and 1,319ms mobile (390px, fast 4G, 4× CPU slowdown).
- Current evidence in this checkout’s `.playwright-mcp/` includes `final-search-repairs-1280.jpg`, `final-opened-maintenance-1280.jpg`, `final-search-rent-roll-390.jpg` and `final-opened-payments-390.jpg`. Both flows were captured at both widths.

## Earlier walkthrough evidence

Screenshots are local to the retained Task checkout in `.playwright-mcp/`. These are examples from the walkthrough, so the test balances and counts vary as records were added. Some intermediate screens predate the last change from More to Sections.

| Comparison or task | Desktop | Phone |
| --- | --- | --- |
| Original Home | `before-home.jpg` | `before-mobile.jpg` |
| New Home and navigation | `home-1280.jpg` | `home-390.jpg`, `finder-390.jpg` |
| Account and setup | `before-auth.jpg`, `sign-in-1280.jpg` | `sign-in-390.jpg`, `before-add-form.jpg`, `add-390.jpg`, `edit-390.jpg` |
| Applications | `review-1280.jpg` | `applicant-390.jpg` |
| Leases | `review-lease-1280.jpg`, `signed-1280.jpg` | `picker-390.jpg`, `builder-390.jpg`, `sign-390.jpg` |
| Money | `rent-roll-1280.jpg` | `ledger-390.jpg`, `payment-recorded.jpg`, `confirm-390.jpg`, `receipt-390.jpg` |
| Operations and analysis | `maintenance-1280.jpg`, `upload-1280.jpg`, `charts-1280.jpg` | `unit-390.jpg`, `rent-390.jpg` |
| Tenant self-service | `tenant-lease-1280.jpg` | `tenant-390.jpg`, `repair-sent-390.jpg`, `repair-390.jpg` |

### Earlier checks

- Production build, TypeScript and ESLint passed. The build retained warnings about the existing template editor CSS, Prisma configuration and workspace lockfiles.
- Scoped Vitest run across the UI and affected workflows passed 902 tests in 147 files. It skipped 56 tests in eight files. The full suite and standalone native browser specs were outside this run.
- Bundled Playwright checked 49 manager-session destinations and variants, five tenant and six signed-out cases at 1280×800 and 390×844. Final destinations had headings, no page overflow and no axe violations under WCAG 2.0/2.1 A and AA tags. Home and Sections also fit at 320px. Interactive walkthroughs spanned several builds. After changes, affected checks were repeated. The matrix distinguishes manual actions from screens only opened.
- Bundled Chrome DevTools Lighthouse reported 100 for accessibility, best practices, SEO and agentic browsing on desktop and mobile Home and sign-in. Home initially shifted by 0.25 on mobile. The final reload traces measured zero layout shift and largest contentful paint at 189ms locally and 1.09s at 412px with fast 4G and 4× CPU slowdown. These are local samples. No field performance or full accessibility certification is implied.
