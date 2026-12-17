# RocketRental experience review

The live tree has 51 page entries. This review uses the current app for coverage and reconciles the October review in this folder with the RocketRental mind map r4, Redisgn r172, RocketRental r337 and saved lease builder, wording, people, attachments and signing flows. The saved designs are unchanged.

## Direction

Use the illustrated evergreen header for rent and account entry. Keep operational pages light with one primary action, compact controls, muted context and clear status text. Shared tokens in `src/styles/globals.css`, shell controls in `src/styles/redisgn.css` and local Inter and Outfit fonts carry through the app. `ManagerShell` and `PageFinder` expose destinations without querying customer records. The mobile tab bar, tenant portal navigation and focused lease builder remain separate.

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

## Review environment

Managed Preview was absent (generation 0). During the walkthrough the private app used loopback port 32196. Open `/sign-in` there with the README demo accounts while the local processes are running. It uses a separate temporary database and mock providers. No public deployment, outbound delivery, spending or live transactions.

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

## Checks

- Production build, TypeScript and ESLint passed. The build retained warnings about the existing template editor CSS, Prisma configuration and workspace lockfiles.
- Scoped Vitest run across the UI and affected workflows passed 902 tests in 147 files. It skipped 56 tests in eight files. The full suite and standalone native browser specs were outside this run.
- Bundled Playwright checked 49 manager-session destinations and variants, five tenant and six signed-out cases at 1280×800 and 390×844. Final destinations had headings, no page overflow and no axe violations under WCAG 2.0/2.1 A and AA tags. Home and Sections also fit at 320px. Interactive walkthroughs spanned several builds. After changes, affected checks were repeated. The matrix distinguishes manual actions from screens only opened.
- Bundled Chrome DevTools Lighthouse reported 100 for accessibility, best practices, SEO and agentic browsing on desktop and mobile Home and sign-in. Home initially shifted by 0.25 on mobile. The final reload traces measured zero layout shift and largest contentful paint at 189ms locally and 1.09s at 412px with fast 4G and 4× CPU slowdown. These are local samples. No field performance or full accessibility certification is implied.
