import { parseMoney } from '@/lib/leases/core';
import { toCents } from '@/lib/ledger/core';
import type { SetupFees } from '@/lib/ledger/lease-setup';
import { lateFeeLimit, limitProblems, type LimitProblem } from './state-leases';
import { isCharged } from './template-content';
import type { TemplateDefinition } from './templates';
import type { WizardDraft } from './types';

const cents = (value: string): number => {
  const money = parseMoney(value);
  return money ? toCents(money) : 0;
};

/** What starting this lease asks the ledger to charge. A deposit already held is not charged again. */
export function feesFromDraft(draft: WizardDraft): SetupFees {
  const petDeposit = draft.petDepositEnabled ? cents(draft.petDeposit) : 0;
  return {
    monthlyRentCents: cents(draft.monthlyRent),
    extras: draft.extras,
    depositCents: Math.max(0, cents(draft.deposit) - cents(draft.heldDeposit)),
    moveInFeeCents: draft.moveInFeeEnabled ? cents(draft.moveInFee) : 0,
    petDepositCents: Math.max(0, petDeposit - cents(draft.heldPetDeposit)),
    prorateFirstMonth: draft.prorateFirstMonth,
    prorateLastMonth: draft.prorateLastMonth,
    rentDueDay: draft.rentDueDay,
  };
}

/** What a template starts a lease with, its fees within the state's own limit for this rent. */
export function startingFees(
  { defaultFees }: Pick<TemplateDefinition, 'defaultFees'>,
  state: string,
  rent: string,
): Partial<WizardDraft> {
  const most = lateFeeLimit(state, Number(parseMoney(rent) ?? 0))?.amount ?? Infinity;
  const lateFee =
    Number(parseMoney(defaultFees.lateFee) ?? 0) > most ? most.toFixed(2) : defaultFees.lateFee;
  return {
    rentDueDay: defaultFees.rentDueDay ?? 1,
    lateFeeEnabled: isCharged(lateFee),
    lateFee,
    graceDays: defaultFees.graceDays,
    moveInFeeEnabled: isCharged(defaultFees.moveInFee),
    moveInFee: defaultFees.moveInFee,
    // Ready for when pets are allowed.
    petDeposit: defaultFees.petDeposit,
    returnedPaymentFee: defaultFees.returnedPaymentFee ?? '',
    keyFee: defaultFees.keyFee ?? '',
  };
}

/** Where this lease's amounts go past a limit its state sets. */
export function leaseLimits(draft: WizardDraft): LimitProblem[] {
  const amount = (value: string, charged = true) =>
    charged ? Number(parseMoney(value) ?? 0) : 0;
  return limitProblems(draft.propertyState, {
    rent: amount(draft.monthlyRent),
    deposit: amount(draft.deposit),
    petDeposit: amount(draft.petDeposit, draft.petDepositEnabled),
    lateFee: amount(draft.lateFee, draft.lateFeeEnabled),
    graceDays: draft.graceDays,
  });
}

/** The amount that keeps to the limit. */
export const withinLimit = ({ part, fix }: LimitProblem): Partial<WizardDraft> =>
  part === 'graceDays' ? { graceDays: Number(fix) } : { [part]: fix };
