# Repairs

A manager, or a helper with **Repairs**, writes down what was phoned in, follows it until it is
done, and can put right everything about it. Tenants report theirs under `/repairs`.

## Pages

| Address                        | What is there                                                 |
| ------------------------------ | ------------------------------------------------------------- |
| `/maintenance`                 | All repairs, by how far they are                              |
| `/properties/<id>/maintenance` | Those of one building, or of one home with `?unit=<id>`       |
| `/maintenance/new`             | A new one                                                     |
| `/maintenance/<id>/edit`       | One repair: all about it, its photos and its activity         |
| `/maintenance/vendors`         | Who does them                                                 |
| `/properties?home=<id>`        | The short form beside a home or a building, with what it cost |

- `newRepairHref` and `repairHref` in `src/lib/maintenance/navigation.ts` make the links. A new one
  can come with its `propertyId`, its `unitId` or `whole=1`, and with who told of it (`tenantId`).
- `returnTo` is where **Back**, **Cancel** and a saved new repair lead. `maintenanceReturn` allows
  lists of repairs, Homes, Today and a tenant's page, and nothing else.

## Where it is

- In a home, or in none: a hall, a roof or a boiler is the building's own. `unitId` is null for it,
  and it is called "Maple Court · Whole building" (`src/lib/maintenance/where.ts`). A house is no
  more than its one home, so there it is always that home.
- A filter on `unit` leaves out what has none, without a word. Ask for the `propertyId` instead.
- **Location** offers every home and building that isn't archived. The office's photos go where the
  repair goes (`photos.ts`), a tenant's stay with their lease.
- When a building becomes a single home, its own repairs become that home's (`updateProperty` in
  `src/lib/properties/data.ts`). When a lease goes to another home, so does what its tenants
  reported: see [the lease page](property-lease-workspace.md).

## What can be put right

`changeRepair` in `src/lib/maintenance/change.ts` saves it all in one step, together with the
activity.

- **Title, description, priority, location and status** always can. So can the **vendor**: a name
  from the list, a new one, or nobody.
- **Booked for** is the day somebody comes, while a repair is assigned or in progress. **Finished
  on** is there once it is done, with today to begin with. A new one has neither. With a vendor or a
  day it becomes assigned; without both it is new again (`edited` in
  `src/components/maintenance/editor-view.ts`).
- **Reported by** and **Date reported** can be changed where the office wrote the repair down
  (`enteredByManager` in `reported.ts`). What a tenant sent says itself who told of it and when.
  Whoever is chosen has to live in the building. Somebody who has moved out since stays the one it
  came from.
- If somebody else has saved it in the meantime, nothing is written and what was typed stays.

## Comments, photos, and all of it

- A comment is changed or deleted by whoever wrote it, and by a manager when a helper did
  (`correctable` in `reported.ts`, `comments.ts`). A tenant's stays as they wrote it. "Edited"
  stands beside one that says something else than at first, for the tenant too.
- A photo has the **⋯** of every other file: a caption, another name, **Delete**.
- **Delete repair** (`remove.ts`) is for one that was entered by mistake. The question counts the
  photos and comments that go with it, and is asked again if there are others by then. What a tenant
  reported, wrote on or added a photo to stays, and the question names **Cancelled** instead. What a
  repair cost stays under Money.

## Who hears of it

- A tenant sees what they told of, and what was entered for their home while they had it. Emails
  go to them only about what they told of. About their own home that lasts as long as they have it;
  about a neighbor's or the whole building, as long as they live there (`concerns.ts`).
- What the office or somebody else noticed about the building is the office's alone.
- The emails are in [email](../notifications/email.md).

## Vendors

- `src/lib/maintenance/vendors.ts` finds a vendor by their name, whatever its capitals, and adds one
  that isn't there yet. So a name typed on a repair is enough.
- A new name goes to all their repairs. **Merge** gives the repairs of one to another, and what that
  one lacks: trade, phone or email. After **Delete** the repairs still say who did them.
- Costs keep the name that was typed there. They don't belong to a vendor.

## Checks

`tests/maintenance`, `tests/tenant-repairs`,
`tests/db/{recorded-repairs,reported-repairs,repairs-by-hand,vendors,repair-mails}.test.ts` and the
browser tests in `tests/maintenance`. `by-hand.spec.ts` puts one right in every part, at 1440 px and
at 390 px.
