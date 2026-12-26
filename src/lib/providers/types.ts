import type { Failure } from '@/lib/payments/failures';
import type { Company, Scale } from '@/lib/screening/letter';

export type Money = { amountCents: number; currency: 'usd' };
export type PaymentMethodType = 'card' | 'ach';
export type CardFunding = 'credit' | 'debit' | 'prepaid';

/** Somebody who pays rent. */
export type Payer = {
  organizationId: string;
  tenantId: string;
  name: string;
  email: string | null;
};

/** What they added on the provider's page. Never a card or account number, only its last four digits. */
export type AddedMethod = {
  /** Stands for it at the provider. */
  token: string;
  /** Themselves, as the provider knows them. */
  customer: string | null;
  type: PaymentMethodType;
  last4: string | null;
  /** The bank, or the kind of card. */
  brand: string | null;
  /** Of a card, where the provider knows. */
  funding: CardFunding | null;
  /** A bank account that they have to confirm first, with two small deposits: that, and the page for it. */
  setupId?: string | null;
  confirmUrl?: string | null;
};

/** What became of a payment. */
export type PaymentAnswer =
  | { id: string; status: 'pending' | 'succeeded' }
  /** No money has moved, or it went back. There may be no id for it. */
  | { id: string | null; status: 'failed'; failure: Failure };

/** How a payment stands by now. */
export type PaymentNews = PaymentAnswer & {
  /** What went back of it after it had arrived. Missing where the provider doesn't keep that. */
  back?: {
    /** By now, and with what a card cost on top. */
    refundedCents: number;
    /** How much of that was the card's fee, as far as it went back from here. */
    feeCents: number;
    /** The bank took all of it back, because the tenant says that they never agreed to it. */
    taken: boolean;
  };
};

/** One that was refused has no id. */
export type RefundAnswer = { id: string | null; status: 'pending' | 'succeeded' | 'failed' };

/** Takes the rent for one landlord. Each of these throws only where it got no answer. */
export interface PaymentsProvider {
  readonly name: 'mock' | 'stripe';
  /** The landlord's account there. What was saved in one can't be used with another. */
  readonly accountId: string | null;
  /** No money moves. */
  readonly test: boolean;
  /** What tenants can pay with now. */
  readonly takes: readonly PaymentMethodType[];
  /** For how long it knows a request again. After that, asking once more could take the money twice. */
  readonly remembersMs: number;
  /** How long money from a bank is on its way. */
  readonly bankTakes: string;

  /** The address of the page where a tenant adds a bank account or a card. */
  addMethod(input: {
    payer: Payer;
    /** Who they are there, when they have saved something already. */
    customer: string | null;
    type: PaymentMethodType;
    /** The page of the app that they come from and go back to. */
    back: string;
    /** Where the app can be reached from outside. It throws while nobody has said so. */
    origin: () => string;
  }): Promise<string>;
  /** What they added there. Null when it is not theirs, or when they changed their mind. */
  addedMethod(input: { id: string; payer: Payer }): Promise<AddedMethod | null>;
  /** Whether they confirmed a bank account by now. "No" when they can't any more. */
  confirmedMethod(input: { setupId: string }): Promise<'yes' | 'no' | 'waits'>;
  /** Forgets a method that they don't want to use any more. */
  removeMethod(input: { token: string }): Promise<void>;

  /** Takes the money for a payment that is on the ledger. */
  charge(input: {
    paymentId: string;
    organizationId: string;
    /** The home that it is for. */
    about: string;
    /** The tenant is here and asks for it. Autopay does without them. */
    present: boolean;
    method: { token: string; customer: string | null; type: PaymentMethodType };
    money: Money;
    /** The same request has the same key: its money is taken once. */
    key: string;
  }): Promise<PaymentAnswer>;
  /** What became of a request that got no answer. Null when it never got there. */
  findPayment(input: {
    paymentId: string;
    customer: string | null;
    askedAt: Date;
  }): Promise<PaymentAnswer | null>;
  /** How a payment stands now. Null when the provider doesn't know it. */
  paymentStatus(input: { id: string; takenAt: Date; now: Date }): Promise<PaymentNews | null>;
  refund(input: {
    chargeId: string;
    amountCents: number;
    /** How much of it is the card's fee. */
    feeCents: number;
    key: string;
  }): Promise<RefundAnswer>;
  /** Sends a home's rent on to its owner. Only the test provider has this, and only pretends to. */
  payout?(input: { money: Money; key: string }): Promise<{ id: string; status: 'pending' }>;
}

export type ScreeningState = 'pending' | 'complete' | 'failed';
export type ScreeningReportResult = {
  id: string;
  status: ScreeningState;
  creditScore?: number;
  background?: 'clear' | 'review';
  eviction?: 'clear' | 'review';
  /** Who made it, and what its score means: whoever is declined over it has to be told. */
  company?: Company;
  score?: Scale;
};
export interface ScreeningProvider {
  readonly name: string;
  request(input: {
    applicationId: string;
    applicantName: string;
    applicantEmail: string;
    consent: { consentedAt: Date; version: string; revokedAt?: Date | null };
  }): Promise<{ id: string; status: ScreeningState }>;
  status(requestId: string): Promise<ScreeningState>;
  report(requestId: string): Promise<ScreeningReportResult>;
}

export type CompStatus = 'listed' | 'leased';
export type Comparable = {
  id?: string;
  address: string;
  monthlyRentCents: number;
  bedrooms: number;
  bathrooms?: number;
  squareFeet: number;
  distanceMiles: number;
  /** Compass bearing from the subject, used to place the comp on the map. */
  bearingDegrees?: number;
  status?: CompStatus;
  /** ISO date the comp was listed or leased. */
  observedAt?: string;
  source?: string;
  /** Property features that make a comp a poor match (for example furnished, short-term). */
  caveat?: string;
};
export type CompsSearch = {
  postalCode: string;
  bedrooms: number;
  bathrooms?: number;
  squareFeet?: number;
  minSquareFeet?: number;
  maxSquareFeet?: number;
  radiusMiles?: number;
  withinDays?: number;
  status?: CompStatus;
  limit?: number;
};
export interface CompsProvider {
  readonly name: string;
  search(input: CompsSearch): Promise<Comparable[]>;
}
