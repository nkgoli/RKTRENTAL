import type { RentExtra } from '@/lib/ledger/core';
import type { TemplateDefinition, TemplateItem, TermOverride } from './templates';

export const WIZARD_STEPS = ['Term', 'Rent', 'People', 'Details', 'Agreement', 'Review'] as const;

export const STEP_COUNT = WIZARD_STEPS.length;
export const STEP = {
  term: 0,
  rent: 1,
  people: 2,
  details: 3,
  agreement: 4,
  review: 5,
} as const;

export type EndDateOption = 'full-year' | 'month-to-month' | 'custom';

/** A lease being written. Dates and money are as typed. */
export type WizardDraft = {
  /** 2 since the whole agreement became one document; earlier leases also carried fixed lists. */
  flow: 2;
  unitId: string;
  /** The home and the tenants as the lease names them, filled in from their records. */
  propertyAddress: string;
  propertyState: string;
  tenantNames: string;
  propertyType: 'SINGLE_UNIT' | 'MULTI_UNIT';
  yearBuilt: number | null;
  tenantIds: string[];
  primaryTenantId: string;
  occupants: string;
  lessorName: string;
  lessorAddress: string;
  lessorPhone: string;
  lessorEmail: string;
  leaseType: 'fixed' | 'month-to-month';
  startDate: string;
  /** Resolved from endOption: the calculated date, or the custom one. */
  endDate: string;
  endOption: EndDateOption;
  customEndDate: string;
  renewalNoticeDays: number;
  monthlyRent: string;
  rentDueDay: number;
  /** What is charged with the rent, like parking, or taken off it. */
  extras: RentExtra[];
  prorateFirstMonth: boolean;
  prorateLastMonth: boolean;
  deposit: string;
  /** What the landlord already holds from the lease being renewed, so it is not charged again. */
  heldDeposit: string;
  heldPetDeposit: string;
  lateFeeEnabled: boolean;
  lateFee: string;
  graceDays: number;
  moveInFeeEnabled: boolean;
  moveInFee: string;
  petDepositEnabled: boolean;
  petDeposit: string;
  returnedPaymentFee: string;
  keyFee: string;
  /** 'auto-renew' and 'pets-allowed'. */
  options: string[];
  assignedParking: boolean;
  tenantUtilities: string[];
  landlordUtilities: string[];
  appliances: string[];
  balconyPatio: boolean;
  sharedLaundry: boolean;
  floodZone: boolean;
  template: TemplateDefinition | null;
  /** Values typed for this lease only, by field. */
  placeholderValues: Record<string, string>;
  /** Clauses reworded, removed, restored or added on this lease. */
  termOverrides: Record<string, TermOverride>;
  /** The terms of the lease being renewed. */
  renewalTerms: TemplateItem[];
  /** Conflicts a manager looked at and set aside. */
  ignored: string[];
};

export type WizardErrors = Record<string, string>;

export type TenantOption = {
  id: string;
  name: string;
  email: string | null;
  /** What keeps them from signing online, if anything does. */
  problem?: string | null;
};

export const emptyDraft = (overrides: Partial<WizardDraft> = {}): WizardDraft => ({
  flow: 2,
  unitId: '',
  propertyAddress: '',
  propertyState: '',
  tenantNames: '',
  propertyType: 'MULTI_UNIT',
  yearBuilt: null,
  tenantIds: [],
  primaryTenantId: '',
  occupants: '',
  lessorName: '',
  lessorAddress: '',
  lessorPhone: '',
  lessorEmail: '',
  leaseType: 'fixed',
  startDate: '',
  endDate: '',
  endOption: 'full-year',
  customEndDate: '',
  renewalNoticeDays: 60,
  monthlyRent: '',
  rentDueDay: 1,
  extras: [],
  prorateFirstMonth: true,
  prorateLastMonth: true,
  deposit: '',
  heldDeposit: '',
  heldPetDeposit: '',
  lateFeeEnabled: true,
  lateFee: '75',
  graceDays: 5,
  moveInFeeEnabled: false,
  moveInFee: '',
  petDepositEnabled: false,
  petDeposit: '',
  returnedPaymentFee: '',
  keyFee: '',
  options: [],
  assignedParking: false,
  tenantUtilities: [],
  landlordUtilities: [],
  appliances: [],
  balconyPatio: false,
  sharedLaundry: false,
  floodZone: false,
  template: null,
  placeholderValues: {},
  termOverrides: {},
  renewalTerms: [],
  ignored: [],
  ...overrides,
});
