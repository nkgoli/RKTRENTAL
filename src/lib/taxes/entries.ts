import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { centsToDecimal } from '@/lib/ledger/core';
import { TaxError, type BuildingInput, type InterestInput } from './input';

export async function saveInterest(
  organizationId: string,
  { year, loans }: InterestInput,
  client: PrismaClient = db,
): Promise<void> {
  await client.$transaction(async (tx) => {
    for (const { id: mortgageId, cents } of loans) {
      const loan = await tx.mortgage.findFirst({
        where: { id: mortgageId, organizationId },
        select: { id: true },
      });
      if (!loan) throw new TaxError('This loan was removed.');
      if (cents === null) {
        await tx.loanInterest.deleteMany({ where: { mortgageId, year, organizationId } });
        continue;
      }
      const amount = centsToDecimal(cents);
      await tx.loanInterest.upsert({
        where: { mortgageId_year: { mortgageId, year } },
        create: { organizationId, mortgageId, year, amount },
        update: { amount },
      });
    }
  });
}

export async function saveBuilding(
  organizationId: string,
  propertyId: string,
  { buildingCents, rentedSince, rentedUntil }: BuildingInput,
  client: PrismaClient = db,
): Promise<void> {
  const where = { id: propertyId, organizationId };
  await client.$transaction(async (tx) => {
    const { count } = await tx.property.updateMany({
      where,
      data: {
        buildingValue: buildingCents === null ? null : centsToDecimal(buildingCents),
        rentedSince,
      },
    });
    if (!count) throw new TaxError('This property was removed.');
    // It was given up on the day it was archived, unless somebody knows better. One that was brought
    // back in the meantime stays.
    if (rentedUntil)
      await tx.property.updateMany({
        where: { ...where, archivedAt: { not: null } },
        data: { archivedAt: rentedUntil },
      });
  });
}
