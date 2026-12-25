import { parseMoney } from '@/lib/leases/core';
import { isLeaseField } from './fields';
import { STEP, type WizardDraft } from './types';

type TextField =
  | 'lessorName'
  | 'lessorAddress'
  | 'lessorPhone'
  | 'lessorEmail'
  | 'occupants'
  | 'monthlyRent'
  | 'deposit'
  | 'lateFee'
  | 'moveInFee'
  | 'petDeposit'
  | 'returnedPaymentFee'
  | 'keyFee';

/** Where a lease value is set. */
export type ValueSource = {
  step: number;
  /** The draft field that holds it as typed, so the agreement can change it in place. */
  text?: TextField;
  money?: boolean;
  /** Has no field of its own: it is kept with the values typed for this lease. */
  typed?: boolean;
};

const text = (step: number, field: TextField): ValueSource => ({ step, text: field });
const money = (field: TextField): ValueSource => ({ step: STEP.rent, text: field, money: true });
const typed = (step: number): ValueSource => ({ step, typed: true });
const worked = (step: number): ValueSource => ({ step });

const landlordName = text(STEP.people, 'lessorName');
const landlordAddress = text(STEP.people, 'lessorAddress');
const landlordPhone = text(STEP.people, 'lessorPhone');

/** Every value a lease fills in by itself, and the one place it comes from. */
export const VALUE_SOURCES: Record<string, ValueSource> = {
  landlord_name: landlordName,
  owner_agent_name: landlordName,
  landlord_address: landlordAddress,
  owner_agent_address: landlordAddress,
  lessor_notice_address: landlordAddress,
  landlord_phone: landlordPhone,
  emergency_phone: landlordPhone,
  landlord_email: text(STEP.people, 'lessorEmail'),
  tenant_names: worked(STEP.people),
  occupants: text(STEP.people, 'occupants'),

  start_date: worked(STEP.term),
  end_date: worked(STEP.term),
  nonrenewal_notice_days: worked(STEP.term),

  monthly_rent: money('monthlyRent'),
  security_deposit: money('deposit'),
  late_fee: money('lateFee'),
  move_in_fee: money('moveInFee'),
  returned_payment_fee: money('returnedPaymentFee'),
  key_fee: money('keyFee'),
  rent_due_day: worked(STEP.rent),
  first_period: worked(STEP.rent),
  prorated_rent: worked(STEP.rent),
  first_rent_date: worked(STEP.rent),
  last_period: worked(STEP.rent),
  last_rent: worked(STEP.rent),
  grace_period_days: worked(STEP.rent),

  pet_deposit: { ...money('petDeposit'), step: STEP.details },
  approved_pets: typed(STEP.details),
  parking_spaces: typed(STEP.details),
  appliances: worked(STEP.details),
  tenant_paid_utilities: worked(STEP.details),
  landlord_paid_utilities: worked(STEP.details),
};

/** Fees that also have a switch, from when a fee could be set without being charged. */
const SWITCHES: Partial<Record<TextField, 'lateFeeEnabled' | 'moveInFeeEnabled' | 'petDepositEnabled'>> =
  { lateFee: 'lateFeeEnabled', moveInFee: 'moveInFeeEnabled', petDeposit: 'petDepositEnabled' };
const isNothing = (value: string) => !value.trim() || Number(parseMoney(value) ?? 1) === 0;

/** An amount as it was typed. A fee left blank, or at zero, is not charged. */
export function withAmount(field: TextField, value: string): Partial<WizardDraft> {
  const charged = SWITCHES[field];
  return { [field]: value, ...(charged ? { [charged]: !isNothing(value) } : {}) };
}

/** Pets allowed, with the deposit that goes with them, or not. */
export function withPets(
  { options: chosen, petDeposit }: Pick<WizardDraft, 'options' | 'petDeposit'>,
  allowed: boolean,
): Partial<WizardDraft> {
  const options = chosen.filter((option) => option !== 'pets-allowed');
  return allowed
    ? { options: [...options, 'pets-allowed'], ...withAmount('petDeposit', petDeposit) }
    : { options };
}

/** What to show in an amount's field; a fee that is not charged reads as blank. */
export function amountOf(draft: WizardDraft, field: TextField): string {
  const charged = SWITCHES[field];
  return charged && !draft[charged] && !isNothing(draft[field]) ? '' : draft[field];
}

/** Sets one lease value the way its own step would. Null when it cannot be typed as it reads. */
export function withLeaseValue(
  draft: WizardDraft,
  key: string,
  value: string,
): Partial<WizardDraft> | null {
  const source = VALUE_SOURCES[key];
  if (source?.text) return withAmount(source.text, value);
  if (isLeaseField(key) && !source?.typed) return null;
  return { placeholderValues: { ...draft.placeholderValues, [key]: value } };
}

/** A value as it was typed for this lease, for a field that can be changed in place. */
export function typedValue(draft: WizardDraft, key: string): string {
  const field = VALUE_SOURCES[key]?.text;
  return field ? amountOf(draft, field) : (draft.placeholderValues[key] ?? '');
}
