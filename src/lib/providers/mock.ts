import { createHash } from 'node:crypto';
import { testPath } from '@/lib/payments/paths';
import type {
  CardFunding,
  Comparable,
  CompsProvider,
  CompsSearch,
  PaymentAnswer,
  PaymentMethodType,
  PaymentsProvider,
  RefundAnswer,
  ScreeningProvider,
  ScreeningReportResult,
  ScreeningState,
} from './types';

const mockId = (prefix: string, value: string) =>
  `${prefix}_${createHash('sha256').update(value).digest('hex').slice(0, 16)}`;
const positive = (value: number) => Number.isSafeInteger(value) && value > 0;
// Plausible neighbourhood streets for sandbox comps, so the demo does not read "Sample St".
const MOCK_STREETS = ['Oltorf St', 'Lamar Blvd', 'Barton Hills Dr', 'Congress Ave', 'Riverside Dr', 'Cesar Chavez St'];

const HOUR_MS = 3_600_000;
/** How long the test bank takes. */
const CLEARS_AFTER_MS = 48 * HOUR_MS;

type TestMethod = { id: string; last4: string; funding: CardFunding | null; says: string };
/** What a tenant can add while payments are only tests. There is no bank behind any of it. */
export const TEST_METHODS: Record<PaymentMethodType, TestMethod[]> = {
  ach: [
    { id: 'bank', last4: '6789', funding: null, says: 'Payments go through' },
    { id: 'empty', last4: '2227', funding: null, says: 'Payments come back' },
  ],
  card: [
    { id: 'card', last4: '4242', funding: 'credit', says: 'Payments go through' },
    { id: 'debit', last4: '5556', funding: 'debit', says: 'A debit card' },
    { id: 'declined', last4: '0002', funding: 'credit', says: 'Payments are declined' },
  ],
};

/** Test payments: they look like real ones, and no money moves. */
export class MockPaymentsProvider implements PaymentsProvider {
  readonly name = 'mock';
  readonly accountId = null;
  readonly test = true;
  readonly remembersMs = 23 * HOUR_MS;
  readonly bankTakes = '1–2 days';

  constructor(readonly takes: readonly PaymentMethodType[] = ['ach', 'card']) {}

  async addMethod({ type, back }: Parameters<PaymentsProvider['addMethod']>[0]) {
    return testPath(type, back);
  }

  async addedMethod({ id, payer }: Parameters<PaymentsProvider['addedMethod']>[0]) {
    for (const type of ['ach', 'card'] as const) {
      const found = TEST_METHODS[type].find((method) => method.id === id);
      // Everybody has the same ones, and saves one of their own.
      const token = mockId(`pm_${id}`, `${payer.organizationId}:${payer.tenantId}`);
      if (found)
        return {
          token,
          customer: null,
          type,
          last4: found.last4,
          brand: null,
          funding: found.funding,
        };
    }
    return null;
  }

  /** There is nothing to confirm. */
  async confirmedMethod() {
    return 'yes' as const;
  }

  async removeMethod() {}

  async charge({
    paymentId,
    method,
    money,
    key,
  }: Parameters<PaymentsProvider['charge']>[0]): Promise<PaymentAnswer> {
    if (!paymentId || !key || !method.token.startsWith('pm_') || !positive(money.amountCents))
      throw new Error('Payment, method, amount and key required');
    if (method.token.startsWith('pm_declined'))
      return { id: mockId('charge', key), status: 'failed', failure: 'declined' };
    if (method.type === 'card') return { id: mockId('charge', key), status: 'succeeded' };
    const prefix = method.token.startsWith('pm_empty') ? 'charge_returned' : 'charge';
    return { id: mockId(prefix, key), status: 'pending' };
  }

  /** It is never at a loss for an answer, so there is nothing to look for. */
  async findPayment(): Promise<PaymentAnswer | null> {
    return null;
  }

  async paymentStatus({
    id,
    takenAt,
    now,
  }: Parameters<PaymentsProvider['paymentStatus']>[0]): Promise<PaymentAnswer | null> {
    if (!id.startsWith('charge_')) return null;
    if (now.getTime() - takenAt.getTime() < CLEARS_AFTER_MS) return { id, status: 'pending' };
    return id.startsWith('charge_returned')
      ? { id, status: 'failed', failure: 'money' }
      : { id, status: 'succeeded' };
  }

  async refund({
    chargeId,
    amountCents,
    key,
  }: Parameters<PaymentsProvider['refund']>[0]): Promise<RefundAnswer> {
    if (!chargeId || !key || !positive(amountCents))
      throw new Error('Charge, amount and key required');
    return { id: mockId('refund', key), status: 'succeeded' };
  }

  async payout({ money, key }: Parameters<NonNullable<PaymentsProvider['payout']>>[0]) {
    if (!key || !positive(money.amountCents)) throw new Error('Amount and key required');
    return { id: mockId('payout', key), status: 'pending' as const };
  }
}

/** What a report of the sandbox says about itself. Those of the samples say the same. */
export const sandboxReport = (on: Date) => ({
  company: {
    name: 'Sandbox Screening',
    address: '100 Example Street, Austin, TX 78701',
    phone: '512-555-0100',
  },
  score: {
    on: on.toISOString().slice(0, 10),
    ...{ low: 300, high: 850 },
    factors: ['Short credit history', 'Balances close to the limit'],
  },
});

export class MockScreeningProvider implements ScreeningProvider {
  readonly name = 'mock';
  private reports = new Map<string, ScreeningReportResult>();

  constructor(readonly screeningPackage = 'smartmove-plus') {}

  async request(input: {
    applicationId: string;
    applicantName: string;
    applicantEmail: string;
    consent: { consentedAt: Date; version: string; revokedAt?: Date | null };
  }) {
    if (
      !input.applicationId ||
      !input.applicantName ||
      !input.applicantEmail ||
      !input.consent.version ||
      !Number.isFinite(input.consent.consentedAt.getTime()) ||
      input.consent.consentedAt.getTime() > Date.now() ||
      input.consent.revokedAt
    )
      throw new Error('Current applicant consent required');
    const id = mockId('sm', input.applicationId);
    if (!this.reports.has(id))
      this.reports.set(id, {
        id,
        status: 'complete',
        creditScore: 742,
        background: 'clear',
        eviction: 'clear',
        ...sandboxReport(new Date()),
      });
    return { id, status: 'complete' as ScreeningState };
  }

  async status(requestId: string) {
    return this.reports.get(requestId)?.status ?? 'failed';
  }

  async report(requestId: string) {
    const report = this.reports.get(requestId);
    if (!report) throw new Error('Screening report not found');
    return report;
  }
}

export class MockCompsProvider implements CompsProvider {
  readonly name: string = 'mock';
  constructor(readonly radiusMiles = 5) {}
  async search(input: CompsSearch): Promise<Comparable[]> {
    if (
      !/^\d{5}$/.test(input.postalCode) ||
      !Number.isInteger(input.bedrooms) ||
      input.bedrooms < 0
    )
      throw new Error('Valid postal code and bedroom count required');
    const limit = Math.max(0, Math.min(input.limit ?? 3, 10));
    const radius = input.radiusMiles ?? this.radiusMiles;
    const baseSqft = input.squareFeet ?? 850;
    const today = Date.now();
    // Deterministic sandbox data derived from the search only; no keys and no network.
    return Array.from({ length: limit }, (_, index): Comparable => {
      const jitter = mockNumber(`${input.postalCode}:${input.bedrooms}:${index}`);
      const squareFeet = Math.round(baseSqft * (0.88 + (jitter % 25) / 100));
      const leased = index % 2 === 0;
      const daysAgo = 4 + index * 9 + (jitter % 5);
      return {
        id: mockId('comp', `${input.postalCode}:${input.bedrooms}:${index}`),
        address: `${210 + index * 12} ${MOCK_STREETS[index % MOCK_STREETS.length]}, ${input.postalCode}`,
        monthlyRentCents:
          150000 + input.bedrooms * 25000 + index * 5000 + (jitter % 9) * 2500 - 10000,
        bedrooms: input.bedrooms,
        bathrooms: index % 3 === 2 ? 1.5 : 1,
        squareFeet,
        distanceMiles: Number(((index + 1) * 0.3).toFixed(1)),
        bearingDegrees: (index * 137 + (jitter % 40)) % 360,
        status: leased ? 'leased' : 'listed',
        observedAt: new Date(today - daysAgo * 86_400_000).toISOString(),
        source: this.name === 'mock' ? 'Sandbox' : this.name,
        ...(index === 7 ? { caveat: 'furnished, short-term' } : {}),
      };
    }).filter(
      (comp) =>
        comp.distanceMiles <= radius &&
        (input.bathrooms === undefined || comp.bathrooms === input.bathrooms) &&
        (input.minSquareFeet === undefined || comp.squareFeet >= input.minSquareFeet) &&
        (input.maxSquareFeet === undefined || comp.squareFeet <= input.maxSquareFeet) &&
        (input.status === undefined || comp.status === input.status) &&
        (input.withinDays === undefined ||
          Date.parse(comp.observedAt!) >= today - input.withinDays * 86_400_000),
    );
  }
}

function mockNumber(value: string) {
  return createHash('sha256').update(value).digest().readUInt16BE(0);
}

export class MockRentometerProvider extends MockCompsProvider {
  override readonly name: string = 'rentometer';
}
