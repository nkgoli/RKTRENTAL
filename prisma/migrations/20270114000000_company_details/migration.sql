-- Where a company is, how to reach it, and what stands on its letters, emails and pages.
ALTER TABLE "Organization" ADD COLUMN "address" TEXT,
ADD COLUMN "phone" TEXT,
ADD COLUMN "email" TEXT;

CREATE TABLE "CompanyLogo" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompanyLogo_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CompanyLogo_organizationId_key" ON "CompanyLogo"("organizationId");

ALTER TABLE "CompanyLogo" ADD CONSTRAINT "CompanyLogo_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
