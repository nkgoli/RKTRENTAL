import type { Prisma } from '@prisma/client';
import { may, type Member } from '@/lib/auth/areas';

/**
 * Which files somebody on the team finds in a list: no more than they can open (`access.ts`). What
 * stands with something else isn't listed again: receipts, the photos of a move, and what shows the
 * cost of a deduction.
 */
export const listedFor = (who: Member) =>
  ({
    expenseId: null,
    conditionEntryId: null,
    depositDeductionId: null,
    ...(may(who, 'MONEY') ? {} : { depositLetterOf: { is: null } }),
    ...(may(who, 'REPAIRS') ? {} : { maintenancePhoto: { is: null } }),
  }) satisfies Prisma.DocumentWhereInput;
