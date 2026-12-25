import type { IncludeWhen, TemplateFees } from './templates';

/** Fields whose value follows local law. */
export type LocalField =
  | 'deposit_return_period'
  | 'entry_notice'
  | 'landlord_notice_period'
  | 'tenant_notice_period'
  | 'move_in_report_days';

/** Where a rule comes from. */
export type Source = { cite: string; url: string };

/** What the law sets, as it reads in the lease. Without a source it is only a common term. */
export type LocalRule = Partial<Source> & {
  value: string;
  /** What a new lease says when that is kinder than the least the law allows. */
  start?: string;
};
export const rule = (value: string, cite: string, url: string, start?: string): LocalRule => ({
  value,
  cite,
  url,
  ...(start ? { start } : {}),
});

/** A notice the state wants in the lease. */
export type StateNotice = Source & {
  id: string;
  title: string;
  body: string;
  includeWhen?: IncludeWhen;
  /** The law asks for bold or otherwise conspicuous type. */
  bold?: boolean;
  /** Another of the state's notices that cannot be true in the same lease. */
  replaces?: string;
};

/** The most a deposit can be, in months of rent. */
export type DepositCap = Source & {
  months: number;
  /** Who the limit is for, or when it is a different one. */
  note?: string;
  /** Higher rents have no limit. */
  rentUpTo?: number;
  /** A pet deposit counts toward the limit. */
  withPets?: boolean;
};

/** The most a late fee can be: a share of the monthly rent, a flat amount, or both. */
export type LateFeeCap = Source & {
  percent?: number;
  /** The share is of what is unpaid, and not of the whole rent. */
  ofUnpaid?: true;
  flat?: number;
  /** A higher flat limit above this rent. */
  flatOver?: { rent: number; flat: number };
  /** Which limit applies when there are two. */
  take?: 'greater' | 'lesser';
};

export type StateLaw = {
  rules: Partial<Record<LocalField, LocalRule>>;
  depositMonths?: DepositCap;
  /** Days that must pass before a late fee. */
  graceDays?: Source & { days: number };
  lateFeeCap?: LateFeeCap;
  /** Starting amounts that differ from the general lease. */
  fees?: Partial<TemplateFees>;
  /** In every lease for this state. */
  disclosures?: StateNotice[];
  /** For some leases only; offered when a manager adds a clause. */
  optional?: StateNotice[];
};
