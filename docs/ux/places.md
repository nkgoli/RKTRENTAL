# The four places

The manager's app has four places: **Today**, **Homes**, **Money** and **Leasing**. What is one step
away from them is in a panel beside the page, not on a page of its own. All other pages belong to one
of the places or to the account (`src/components/shell/nav.ts`), and every address from before still
works.

| Place   | Address       | Built from                              |
| ------- | ------------- | --------------------------------------- |
| Today   | `/dashboard`  | `src/lib/today`, `src/components/today` |
| Homes   | `/properties` | `src/lib/homes`, `src/components/homes` |
| Money   | `/money`      | Leads to `/returns` for now             |
| Leasing | `/leasing`    | Leads to `/leases` for now              |

## What colors mean

The same everywhere, and nothing else is colored (`src/styles/color.css`, `data-mark`):

| Mark            | Color         | Meaning                                  |
| --------------- | ------------- | ---------------------------------------- |
| `paid`          | Green         | Paid                                     |
| `way`           | Blue          | On its way from the bank; month to month |
| `late`          | Red           | Needs you: late rent, an urgent repair   |
| `ends` / `soon` | Yellow / pale | A lease that ends within 3 / 6 months    |
| `fix`           | Purple        | A repair                                 |
| `vacant`        | Gray stripes  | Nobody lives there                       |
| `ink` / `plain` | Black / gray  | Chosen; everything else                  |

## How a place works

- **Its data** is loaded once on the server and kept by the page. `useLive` loads it again through a
  server action after something was saved, and when somebody comes back to the tab after five minutes.
  A place doesn't use `router.refresh()`: Next.js drops a refresh when the address changes before the
  answer is there.
- **What is open** is in the address too (`useAddress`): `/properties?home=<unit>`, `&look=leases`,
  `&only=late`, `&view=list`, `?add=payment`. A link opens it, Back closes it, reloading keeps it.
- **`useBeside`** shows a home, or the choice of one, beside Today and Homes. `follow()` in
  `src/components/shell/go.ts` asks the page first whether it can open a link where it is; otherwise
  the browser goes there.
- **A place heads itself.** All other pages get their heading, their way back and their buttons from
  the frame (`ManagerShell`, `PageHeader`).

## Homes

- `src/lib/homes/load.ts` reads all homes of a landlord in one go; `look.ts` says what is on a tile
  for rent, leases and repairs; `plan.ts` puts the homes of a building on floors, by their numbers.
- Buildings are drawn for up to 200 homes. More are shown as a list.
- Rent is recorded with the same rules as everywhere (`savePaymentAction`), a reminder goes through
  the same check and preview as on `/notifications`.
- A repair is written down in one step (`src/lib/maintenance/record.ts`): urgent, to do, booked for a
  day, or done. `MaintenanceRequest.bookedFor` is the day somebody comes. A cost becomes an expense of
  the property in the same step.

## Today

- `src/lib/today/tasks.ts` turns the homes into rows. They are sorted by how much they matter, and
  the longest waiting comes first. **Coming up** looks 30 days ahead.
- A row whose thing was done stays where it was, with a check, until the page is opened again.
- The number beside **Today** is how many rows wait. On other pages it is counted while the page loads
  and kept for 20 seconds (`waitingFor` in `src/lib/today/load.ts`).
- The rent of a month is what `loadPaymentsOverview` says, like on `/payments`.

## Checks

`tests/today`, `tests/homes`, `tests/shell`, `tests/find`, `tests/db/{today,homes,find,recorded-repairs}.test.ts`
and the browser tests `tests/today/today.spec.ts` and `tests/homes/homes.spec.ts`, which run at
1440 px and at 390 px.
