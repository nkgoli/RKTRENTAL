# Deleting a draft lease

**Delete draft** is under **⋯** on the page where the lease is written, and beside a draft in the lists
of leases. Both use `DeleteDraftDialog` and `deleteDraftLeaseAction`; the server decides whether a
draft can go (see [property-lease-workspace.md](property-lease-workspace.md)).

- **When it shows.** Once the draft is stored, and until it is sent or started. A lease that was sent
  before and taken back keeps its history, so it can't be deleted.
- **The dialog** names the home, the first tenant and the number of files. For a renewal it says that
  the current lease stays active. Cancel has the focus first.
- **While it is deleted** the page shows "Deleting…" and can't be changed. Nothing is saved until the
  answer is there, so a late save can't bring the draft back. What was typed is still there, and
  saved, when the server says no; its reason stays in the dialog.
- **Afterwards** the page of the lease leads to the home in Leasing, and a list leads back to itself,
  with "Draft lease deleted." A draft that was gone already, for example deleted in another tab, says
  "That draft was already deleted."

The page lists the home's applicants while nobody is on the lease: one who was promoted can be added,
one who wasn't has **Review**. **New tenant** writes down somebody who never applied. Every way to
Applications saves the lease first and asks when that fails. A click with Ctrl, Cmd or Shift is left
to the browser.

Tests: `tests/lease-editor/{saving,tenants}.test.tsx`, `tests/lease-create/delete-draft*`,
`tests/lease-create/draft-deleted.test.ts`, `tests/lease-create/{lease-create,applicant-promotion}.spec.ts`.
