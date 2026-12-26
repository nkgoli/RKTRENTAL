-- A home as it is offered to everybody who has the address of its page.
ALTER TABLE "Organization" ADD COLUMN "listingSlug" TEXT;
CREATE UNIQUE INDEX "Organization_listingSlug_key" ON "Organization"("listingSlug");

CREATE TYPE "ListingPets" AS ENUM ('NONE', 'CATS', 'DOGS', 'BOTH');

CREATE TABLE "Listing" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "unitId" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "openSince" TIMESTAMP(3),
  "openedById" TEXT,
  "deposit" DECIMAL(12,2),
  "moveInFee" DECIMAL(12,2),
  "freeOn" DATE,
  "pets" "ListingPets",
  "text" TEXT,
  "phone" TEXT,
  "showsAddress" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Listing_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Listing_id_organizationId_key" ON "Listing"("id", "organizationId");
CREATE UNIQUE INDEX "Listing_unitId_organizationId_key" ON "Listing"("unitId", "organizationId");
CREATE UNIQUE INDEX "Listing_organizationId_slug_key" ON "Listing"("organizationId", "slug");
ALTER TABLE "Listing"
  ADD CONSTRAINT "Listing_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "Listing_unitId_organizationId_fkey"
    FOREIGN KEY ("unitId", "organizationId") REFERENCES "Unit"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

-- Only photos somebody chose for it, each made anew without what the camera wrote into it.
CREATE TABLE "ListingPhoto" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "listingId" TEXT NOT NULL,
  "documentId" TEXT NOT NULL,
  "position" INTEGER NOT NULL,
  "width" INTEGER NOT NULL,
  "height" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ListingPhoto_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ListingPhoto_listingId_documentId_key" ON "ListingPhoto"("listingId", "documentId");
CREATE INDEX "ListingPhoto_documentId_idx" ON "ListingPhoto"("documentId");
ALTER TABLE "ListingPhoto"
  ADD CONSTRAINT "ListingPhoto_listingId_organizationId_fkey"
    FOREIGN KEY ("listingId", "organizationId") REFERENCES "Listing"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "ListingPhoto_documentId_organizationId_fkey"
    FOREIGN KEY ("documentId", "organizationId") REFERENCES "Document"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ListingQuestion" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "listingId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "phone" TEXT,
  "text" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "answeredAt" TIMESTAMP(3),
  CONSTRAINT "ListingQuestion_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ListingQuestion_organizationId_answeredAt_idx" ON "ListingQuestion"("organizationId", "answeredAt");
CREATE INDEX "ListingQuestion_listingId_createdAt_idx" ON "ListingQuestion"("listingId", "createdAt");
ALTER TABLE "ListingQuestion"
  ADD CONSTRAINT "ListingQuestion_listingId_organizationId_fkey"
    FOREIGN KEY ("listingId", "organizationId") REFERENCES "Listing"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
