-- A cost can be for one home of a property. Without one it is for all of it, as every cost was so far.
ALTER TABLE "Expense" ADD COLUMN "unitId" TEXT;
ALTER TABLE "RepeatingCost" ADD COLUMN "unitId" TEXT;

CREATE INDEX "Expense_unitId_occurredOn_idx" ON "Expense"("unitId", "occurredOn");
CREATE INDEX "RepeatingCost_unitId_idx" ON "RepeatingCost"("unitId");

ALTER TABLE "Expense" ADD CONSTRAINT "Expense_unitId_propertyId_organizationId_fkey" FOREIGN KEY ("unitId", "propertyId", "organizationId") REFERENCES "Unit"("id", "propertyId", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RepeatingCost" ADD CONSTRAINT "RepeatingCost_unitId_propertyId_organizationId_fkey" FOREIGN KEY ("unitId", "propertyId", "organizationId") REFERENCES "Unit"("id", "propertyId", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- What a repair cost was written down with the number of its home at the end: "Leaking tap · 4B".
UPDATE "Expense" cost SET "unitId" = home.id
FROM "Unit" home
WHERE home."propertyId" = cost."propertyId"
  AND home."organizationId" = cost."organizationId"
  AND NOT home."isImplicit"
  AND cost.category = 'REPAIRS'
  AND right(cost.description, length(' · ' || home.number)) = ' · ' || home.number;
