# File and document storage

Documents/photos attached to exactly one lease, property, unit, expense, entry of a condition
report, deduction from a deposit, message or house rule (`Document` in `prisma/schema.prisma`). Limits:
PDF, JPG/JPEG, PNG, HEIC/HEIF, DOC, DOCX, max 25 MB; extension, MIME and magic bytes are all
checked (`validation.ts`). `proxyClientMaxBodySize` in `next.config.ts` lets requests of
that size through; Next.js cuts them off after 10 MB otherwise.

## Configuration (env, no secrets in repo)

| Variable                                   | Meaning                                                            |
| ------------------------------------------ | ------------------------------------------------------------------ |
| `STORAGE_DRIVER`                           | `local` or `s3` (default: `s3` when `S3_BUCKET` set, else `local`) |
| `STORAGE_LOCAL_DIR`                        | Local-dev directory (default `.data/storage`)                      |
| `S3_ENDPOINT`                              | S3-compatible endpoint, e.g. MinIO `http://localhost:9000`         |
| `S3_BUCKET`, `S3_REGION`                   | Bucket / region (`AWS_*` fallbacks accepted)                       |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Credentials from the deployment secret store                       |
| `S3_FORCE_PATH_STYLE`                      | `true` for MinIO-style path addressing                             |

Both drivers implement `StorageAdapter` (`types.ts`): `put/get/delete/getSignedUrl`.
The S3 adapter signs SigV4 directly (no SDK dependency) and works with AWS S3
and MinIO. Local storage cannot sign URLs, so the API streams bytes instead.

## API (`src/app/api/files/`)

Auth is the session cookie from `src/lib/auth`; unauthenticated requests get 401.

- `POST /api/files` — multipart server upload (`file`, `targetType`+`targetId`
  or `leaseId`/`propertyId`/`unitId`, optional `kind`, `name`) → `201 {file}`
- `POST /api/files/upload-url` — JSON `{fileName,mimeType,sizeBytes,targetType,targetId,kind?}`
  → signed PUT URL (S3 only; `501` on local, use server upload)
- `GET /api/files?targetType=lease&targetId=…` — list
- `GET /api/files/:id/preview` — inline; `GET /api/files/:id/download` — attachment
  (S3: `302` to a signed GET URL; local: streamed). `?small` on a photo's preview
  sends a JPEG 320 pixels wide
- `GET /api/files/:id?meta=1` — metadata; `DELETE /api/files/:id` — managers only

## Access

`access.ts` defines the small `FileAccess` interface. Production wiring
(`createPrismaFileAccess`) reuses `buildLeaseAccessWhere` from the auth policy:
managers within their organization; helpers what belongs to their work; owners
only files of their own properties, with the receipts of what was spent on them;
tenants only files of their own lease, of the conversations they are in and of the house rules
that count for them. A tenant who moved out while the others stayed keeps the files of the
agreement they signed (`signedFileExists`), and no others of that lease. Other roles are denied. Tests inject a stub `FileAccess`/`TargetLookup`
(see `tests/storage/`), so no TODO hook remains — swap the stub there.

For a helper, `areasOf` says whose work a file is: a lease's files, the papers of
a building, what came with a message and house rules are leasing, photos of a repair are repairs, receipts and the letter
about a deposit are money. What a home looks like, and how it was at a move, all of
them see. `KEPT_BY` says where they can add, arrange and delete files. Lists leave
out what somebody can't open (`listedFor` in `lists.ts`).

## Photos of a move-in or move-out

`POST /api/condition` (`room`, `file`) keeps a photo as a JPEG of at most 2000 pixels, upright
and without its EXIF data, as an entry of a [condition report](../../../docs/ux/places.md#moving-in-and-out).
Both sides of that lease can open it like any other file. It can't be sent or deleted through
`/api/files`: `src/lib/condition/store.ts` knows until when a report can be changed.

## What comes with a message

`POST /api/messages` (`with` or `building`, `text`, `key`, up to five times `file`) keeps photos like
those above, and PDFs and Word files as they are, with a [message](../../../docs/ux/places.md#messages).
They stay with it: nobody can change or delete them, and `/api/files` takes none. A file sent to a
whole building is stored once.

## What comes with a house rule

`POST /api/house-rules` keeps up to five files with a [rule](../../../docs/ux/places.md#house-rules), in the
same way (`attached.ts`). Whoever changes the rule can take them off again; `/api/files` neither takes
nor deletes any.

## Receipts for what a deposit paid for

A manager, or a helper who keeps the books, adds and deletes files of a [deduction](../../../docs/ux/places.md#returning-a-deposit)
until its statement is sent. From then on nobody can, unless it is reopened, and the tenants of
that lease can open them.

## Photos for everybody

A photo that a manager puts in a [listing](../../../docs/ux/places.md#listings) is
copied to `org/<organization>/listing/<photo>-small.jpg` and `-large.jpg` by
`webPictures` (`pictures.ts`, with `sharp`), without its EXIF data.
`/rent/<landlord>/<home>/photos/<photo>-large.jpg` serves the copy to everybody
while the listing is open. Nothing else is public. Deleting the `Document`
deletes its copies too.

Run tests: `npx vitest run tests/storage tests/listings`
