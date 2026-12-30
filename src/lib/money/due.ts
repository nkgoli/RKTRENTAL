import type { PrismaClient } from '@prisma/client';
import { enterDueCosts } from '@/lib/expenses/repeats';
import { enterDueIncome } from '@/lib/income/repeats';

/** Enters every cost and other income of a landlord that has come due. */
export async function enterDueMoney(who: {
  organizationId: string;
  client?: PrismaClient;
  now?: Date;
}): Promise<void> {
  await Promise.all([enterDueCosts(who), enterDueIncome(who)]);
}
