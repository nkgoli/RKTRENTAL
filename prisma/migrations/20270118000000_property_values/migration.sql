-- What a property was worth on a day, as somebody entered it.
CREATE TABLE "PropertyValue" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "propertyId" TEXT NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "valuedOn" DATE NOT NULL,
  "source" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PropertyValue_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PropertyValue_amount_check" CHECK ("amount" > 0)
);
-- A day has one value. Another one for it puts the first right.
CREATE UNIQUE INDEX "PropertyValue_propertyId_valuedOn_key" ON "PropertyValue"("propertyId", "valuedOn");
CREATE INDEX "PropertyValue_organizationId_propertyId_idx" ON "PropertyValue"("organizationId", "propertyId");
ALTER TABLE "PropertyValue"
  ADD CONSTRAINT "PropertyValue_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "PropertyValue_propertyId_organizationId_fkey"
    FOREIGN KEY ("propertyId", "organizationId") REFERENCES "Property"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
