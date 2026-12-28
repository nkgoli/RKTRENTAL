# Property, unit and lease workspace: audit and conventions

Scope: the property/unit workspace header and overview (`src/components/workspace/`) and the lease
detail page (`src/app/(manager)/leases/[id]/`). The draft and ledger slices own their functional
changes. They should follow the conventions below.

## Screen audit (before)

| Screen                          | Issue                                                                                                                                                     | Change made                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Property header                 | Address on its own line, type label beside the badge and a full-width "Edit property" button on a third row. The header took about 230px before the tabs. | Status badge sits beside the title. Address and type share one muted meta row with a compact **Edit** action (`aria-label="Edit property"`, tooltip). Cover reduced to 120px. The unit switcher no longer stretches to full width.                                                                                                                                                                                                                                                                                                                                                                 |
| Property overview: details card | Address and type repeated the header.                                                                                                                     | Removed both rows. The card keeps year built, units and owner. The component still accepts `address`/`typeLabel` (deprecated) so existing callers compile.                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Payments strip                  | Text button "Send payment reminder" plus a separate "Reminder history" text link. The caption "All dates · includes…" was hard to read.                   | **Send reminder** (bell, secondary) appears only when there is an overdue balance. History is an icon-only action with a tooltip. Caption: "Total to date; includes older arrears and assessed fees". "View payments" became **Payments →**.                                                                                                                                                                                                                                                                                                                                                       |
| Next steps                      | Decorative "↗" glyph, gradient card and small hit area.                                                                                                   | Each row is a whole 44px link with a trailing chevron. The card uses a plain surface.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Units table                     | Ghost "Open" text button in every row.                                                                                                                    | Icon-only chevron action named "Open unit N". The mobile cards keep the labelled button.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Unit facts / unit lease line    | Text button "Edit unit" and a plain "View lease" link.                                                                                                    | **Edit** action (pencil, `aria-label="Edit unit"`). **View lease →** uses the same action style.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Lease header                    | A decorative ✳ after the title, a "←" text arrow and a summary line that repeated the signature state.                                                    | Removed the ✳. The back link uses the arrow-left icon. The summary row shows status, tenants (people icon) and online payments (card icon).                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Lease signing banner            | A large card with a full-size primary button plus the sentence "Owner / lessor signing link: Open signing page", shown on every tab and in every state.   | One compact `Agreement signing` bar whose tone and copy follow the state: **done** (green tint, check, "Signed Nov 24, 2025"), **pending** (Sent/Partially signed) or **attention** (Not sent/Declined, amber tint). For pending and attention states the action reads **Review signatures** and is primary, except on drafts, where it is quiet because the page already leads with "Continue in lease wizard". Signed leases get a quiet **Agreement** link. That link is hidden on the Agreement tab, which already has the signer panel. **Signing page** (external icon) is always available. |
| Lease overview cards            | "One property · one unit" badge, the sentence "This lease covers…", text arrows "→" and the signature repeated in "Agreement & move-out".                 | Coverage now appears on the address line ("… · Whole property" or "Unit 4B only"). Header links are trailing-arrow actions (**Property**, **Manage agreement**, **View rent ledger**). The card is now "Notice & move-out" because the signing bar owns the signature status. Tenant rows end in a chevron.                                                                                                                                                                                                                                                                                        |
| Lease payments / activity       | Ghost button "View payments →" and a full-width "See each party's current signature status" button.                                                       | **View payments →** action. **Signature status** (signature icon, secondary) keeps the full sentence as its accessible name.                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

Preserved: every href, permission gate, server action, confirmation and form, as well as the
`Lease summary` landmark, the back-link text, `View payments`, `Manage agreement`,
`View rent ledger`, `Lease documents (n)`, `View lease`, `Open unit N` and the
`Edit property` and `Edit unit` accessible names.

## Visual conventions for subsequent slices

1. **Actions use `Action` from `@/components/ui`.** It takes an `icon` (any shell `Icon` key or
   one of `edit`, `bell`, `history`, `signature` or `external`), a full `label` and optional short `text`.
   - If the visible text is shorter than the label, the full label becomes the `aria-label` and a
     hover/focus tooltip (`data-tip`).
   - With no text, the action is icon-only and must be named by `label`.
   - Tones: `quiet` (default link-like), `secondary` (bordered) and `primary` (one per area at
     most, for the next required step).
   - `trailing` puts the icon after the text. Use it for "go to" arrows and chevrons. Leading
     icons describe the action itself (edit, remind, sign).
   - `document` renders a plain `<a>`. Use it for lease section links, which must reload the
     whole document.
2. **No typed glyph arrows** ("→", "↗", "←", "✳") in UI copy. Use the icon set.
3. **Identity appears once.** The workspace or page header owns the name, address, type and
   status. Cards must not repeat them. A card may add only the scope (for example "Unit 4B only").
4. **Status chips remain text badges** (success/info/warning/danger). Money that is owed stays
   `--design-danger`. Collected or paid amounts stay neutral or text colour.
5. **Banners are single rows** with a `data-state` of `done`, `pending` or `attention`, a status
   icon, a short headline and an `action-group` on the right. They wrap on mobile. Do not write
   explanatory sentences; the action names carry the meaning.
6. **Touch and focus:** actions are 32px tall on desktop and 44px at ≤640px or with a coarse
   pointer. The global 3px primary `:focus-visible` outline applies. Tooltips open on hover and on
   keyboard focus, extend leftward from the action and never widen the page.
7. **Ledger slice:** use trailing-arrow actions for header links (for example **View payments**)
   and `Action` for row actions. Do not use text "View" buttons. Use the existing badges for
   Paid/Late/Scheduled.
8. **Draft slice:** "Continue in lease wizard" and a "not sent" agreement are both attention
   states. Use the signing-bar pattern rather than a separate card.

9. **Deleting a draft lease** uses `DeleteDraftButton` (`src/components/lease-create/`). It is an
   `Action` with the `danger` tone (trash icon), which opens the shared `ConfirmDialog`. Cancel is
   focused first; the title names the property and unit; the description says what is kept.
   - **Where:** the Drafts rows in the portfolio list ("Delete"), the draft cards in the
     property/unit Leases panel ("Delete") and the lease detail summary row ("Delete draft").
     It is offered only for drafts that are `DRAFT` and `NOT_SENT`.
   - **Server rule:** `deleteLeaseDraft` locks the unit and then the lease, and re-checks status,
     signature, agreements, charges, payments, reminders, autopay and pinned files. A refusal
     stays in the dialog as an error alert.
   - **After deleting:** the browser loads the list it came from (`/leases/draft-deleted`), which
     shows a "Draft lease deleted." toast once.

10. **Removing a lease that was signed elsewhere** uses `RemoveLeaseButton`, beside **Terminate lease**.
    - **Server rule:** `isRemovable` (`src/lib/leases/bring-in.ts`): nothing has come of the lease
      yet, apart from its own charges and the deposit that was held when it was entered. A payment, a
      reminder, an offer or a renewal ends that, and the lease can only be terminated.
    - **What goes:** its charges and files, and the tenants who are here because of it, with a login
      nobody has used. Whoever has chosen a password, or has notes, repairs or another lease, stays,
      and the question names them.
    - **After removing:** the browser opens the home, with "Lease removed."

11. **A lease that is over** keeps its dates in the **Move-out** card: **Edit** changes the last day,
    and **Reopen lease** below the cards undoes the end. The tenant's page has the same two as **Edit
    date** and **Undo move-out**. **Remove notice** is in the form of the notice.
    - **Server rule:** `src/lib/leases/ended.ts`. Ending a lease keeps what it said before in
      `Lease.beforeEnd`, and reopening puts that back, with the leases it had renewed. Of a lease that
      ended before the app kept this, the dates have to do.
    - **Refused:** while a deposit statement is sent, in an archived home, and where somebody else has
      a lease for those days. The reason stands in the dialog and names who. The button is only left
      out where somebody has moved in since.
    - **Rent:** `fitRent` puts back what had come off, and the days since the end are charged like any
      others. No late fee is added for rent whose last day to pay went by while nobody was asked for it.
    - **Activity:** ending, reopening, another last day and a removed notice each leave a note with who
      did it.

12. **Edit terms** opens everything a running lease says about time and money in one dialog
    (`src/app/(manager)/leases/Terms.tsx`). Only fields that were changed are sent, and only what
    matters is asked: proration where a month isn't whole, **Counts from** where rent is another one.
    - **Server rule:** `updateLeaseTerms` (`src/lib/leases/terms.ts`). The lease, its rent, deposit,
      fees and wording change together, or nothing does. [Rent from a month on](rent-ledger.md#another-rent-or-due-day)
      has its own rules.
    - **Money:** where another amount would be owed today, nothing is saved yet (`OwedChanges`). The
      dialog says both amounts, and **Save** becomes **Confirm**. Whoever doesn't see the books only
      hears that charged rent changes.
    - **Signatures:** for a lease that everyone signed in the app, whoever changes what it says today
      chooses **Agreed in writing** or **Sign again**. Nothing is chosen beforehand. Rent for a later
      month asks nothing. See [signing](../leases/signing-ui.md#changed-after-it-was-signed).
    - **What was signed** stands below what the lease says now as "When signed: …", here and on the
      tenant's lease page (`src/lib/esign/when-signed.ts`). It is only said for leases with a record
      of what was signed.
    - **Refused:** dates that another lease of the home has, a start or an end that leaves out rent
      somebody has paid, and leases that are over: those are reopened first. The reason stands beside
      the day that was changed.
    - **Activity:** one note per change, with what it said before: "Late fee $75 → $50 · Signatures
      kept".

13. **Tenants** on a running lease can change while it goes on (`LeasePeople` in
    `src/app/(manager)/leases/[id]/LeasePeople.tsx`). **Add** stands in the head of the card, and what
    can be done about one of them under the ⋯ beside the name. The dialogs are in
    `src/app/(manager)/leases/PeopleDialogs.tsx`; the tenant's page opens the same ones.
    - **Server rule:** `src/lib/leases/people.ts`. Somebody who moved out while the others stayed is a
      `FormerTenant`, with the day they left. `LeaseTenant.joinedOn` is the day somebody moved in,
      where that wasn't the first day. There always is one tenant left, and one of them is the primary.
    - **Record move-out** on a tenant's page asks **Who moved out** where several people live: only
      this one, or everyone. Everyone ends the lease.
    - **Next lease:** where one follows for the same people, a check says that it changes too. Nobody is
      taken off a lease that is theirs alone.
    - **Signatures:** the same question as for the terms, and only where the signed copy names other
      people afterwards. So undoing a move-out asks nothing, as long as nobody has signed since.
    - **Rent:** it stays with the lease, so nothing on the ledger changes. Autopay of whoever left
      stops, unless they are on the next lease of that home.
    - **Refused:** the only tenant can't leave or be removed: the lease is ended instead. A day has to
      be within the lease, and nobody leaves before they moved in. The reason stands beside the day.
    - **Who counts as a tenant today:** `isTakenOver` and `homesOf` in `src/lib/leases/current.ts`. A
      renewed lease stays active until everybody has moved out, but whoever isn't on the next one has
      left when that begins. Lists, **Find**, messages, repairs, payments and autopay go by it.
    - **Activity:** "Casey Rivera added from Mar 10, 2027", "Casey Rivera moved out Mar 10, 2027".

14. **Change** in the head of the **Unit** card brings a lease to another home (`ChangeHome` in
    `src/app/(manager)/leases/ChangeHome.tsx`). It is for a lease that was entered for the wrong one.
    Tenants who move get a new lease. The lease editor opens the same dialog with **Change home**
    under ⋯.
    - **Server rule:** `changeHome` in `src/lib/leases/home.ts`. The whole stay goes: the leases
      before and after it for the same people, with everything that hangs on them, and a renewal
      that is still being written. Repairs that these tenants reported while they lived there go
      too, with their photos: those of the home to the new home, those of the whole building to its
      building. So does their autopay, unless they still rent the old home under another lease.
    - **What stays:** listing, applications, costs and files of the old home, and repairs that name no
      tenant.
    - **Swap:** where others have a lease for that time and theirs fits into the old home, both change
      places. The dialog names who comes from there, and **Save** becomes **Swap**. If it is somebody
      else by then, nothing is saved.
    - **Refused:** where somebody else is in the way and can't come here in exchange, in an archived
      home, while a deposit statement is sent, and where others have paid rent for days that would be
      this lease's. The reason stands beside the home as soon as it is chosen, where it is known by then.
    - **Rent:** the others in both homes are charged as if the lease had been in the right home from the
      start. Somebody who rents from month to month goes on where this lease had taken over, and stops
      where it does now. If anybody owes another amount today because of that, nothing is saved yet
      (`OwedElsewhere`): the dialog says whose, before and after, and **Save** becomes **Confirm**.
    - **Signatures:** the same question as for the terms, where the signed copy names another home. The
      page then says "When signed: Maple Court 4B" under the address, and the tenant's page too.
    - **Drafts:** `moveDraft` in `src/lib/lease-create/drafts.ts` keeps what was entered. What the lease
      says about the home follows, and the landlord does where the owner is another one. The rent and a
      deposit of one month change only if **Change rent** is ticked. A draft that renews a lease goes
      where that one goes.
    - **Activity:** "Moved from Maple Court 4B to Maple Court 3A · Signatures kept". A lease whose rent
      changed because of it says so as well.

15. **Archive** and **Delete** are at the end of the page of a unit or a property (`PlaceActions` in
    `src/components/workspace/PlaceActions.tsx`). One archives what is no longer rented out, the
    other deletes what was added by mistake.
    - **Archive:** `setUnitArchived` and `setPropertyArchived` in `src/lib/properties/data.ts`. It
      is refused while somebody has a lease, closes the listing, and is undone with **Restore** in
      the same place or on `/properties/archived`. A listing stays closed then. A house is archived
      with its property.
    - **Delete:** `deletePlace` in `src/lib/properties/removal.ts`. Leases, drafts, repairs (those
      of the whole building too), applications, costs, loans and payouts are never deleted along:
      the question names them, and offers **Archive** where that hasn't been done. Files, photos,
      the listing with its questions, invitations, house rules and the ROI analysis go with it, and
      the question counts them. If anything of that has changed since, nothing is deleted and the
      question is asked again.
    - **Somebody else at the same time:** both lock the unit. A lease or a repair that is being
      added either comes first and stops the deletion, or finds no home.

## Verification

- The before and after screenshots were taken at 1440×900 and 390×844 against a local dev server.
  They cover property overview, multi-unit overview, unit overview, and the lease overview,
  payments, agreement, activity and draft views. They are stored locally in
  `tests/evidence/ux-workspace/{before,after}/` (gitignored).
- Keyboard checks:
  - The Edit property link shows a solid focus outline and its tooltip appears on focus.
  - Reminder history shows its tooltip on focus.
  - Tab order runs from the signing bar to the Signing page link. Pressing Enter on the bar's
    agreement action opens the Agreement tab.
  - Pressing Enter on Edit unit opens its dialog. Cancel closes it, and the focus is back on Edit
    unit.
- No horizontal overflow on any captured page at either width.
