import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import {
  applyPayments,
  buildLeaseStatement,
  ChargeInputError,
  createCharge,
  describeCharge,
  describePaymentReference,
  formatMoney,
  isReservedDescription,
  periodLabel,
  summarizeUnits,
  type LedgerGroup,
  loadPropertyLedger,
  paymentMethod,
  scheduledRent,
  statementStatus,
  type RentSchedule,
  type LedgerCharge,
  type LedgerPayment,
} from '../../src/lib/ledger';

const d = (value: string) => new Date(`${value}T00:00:00.000Z`);
const asOf = d('2026-10-15');

const lease: RentSchedule = {
  id: 'L1',
  startDate: d('2026-05-01'),
  endDate: d('2027-04-30'),
  monthlyRentCents: 342_500,
  lateFeeCents: 5_000,
  graceDays: 5,
  steps: null,
  status: 'ACTIVE',
  term: 'FIXED',
  nextStart: null,
};
const rent = (month: string, id = `c-${month}`): LedgerCharge => ({
  id,
  leaseId: 'L1',
  kind: 'RENT',
  amountCents: 342_500,
  dueDate: d(`${month}-01`),
  description: `rent:L1:${month}`,
});
const pay = (id: string, cents: number, at: string, ref = `manual:${id}`): LedgerPayment => ({
  id,
  leaseId: 'L1',
  amountCents: cents,
  status: 'SUCCEEDED',
  paidAt: d(at),
  providerReference: ref,
});

describe('a deposit that was given back', () => {
  const over: RentSchedule = { ...lease, status: 'ENDED', moveOutDate: d('2026-06-30') };
  const deposit: LedgerCharge = {
    id: 'dep',
    leaseId: 'L1',
    kind: 'DEPOSIT',
    amountCents: 100_000,
    dueDate: d('2026-05-01'),
    description: 'setup:deposit:L1',
  };
  const statement = (refund: number, kept = 0) =>
    buildLeaseStatement({
      lease: over,
      charges: [deposit, rent('2026-05'), rent('2026-06'), rent('2026-07')],
      payments: [
        pay('p', 2 * 342_500 + kept, '2026-05-01'),
        { ...pay('r', refund, '2026-06-30'), status: 'REFUNDED' },
      ],
      asOf,
    });

  it('reads as returned and leaves nothing open', () => {
    const { rows, balanceCents, chargedCents } = statement(100_000);
    // July was charged ahead; they were gone by then.
    expect(rows.map((r) => [r.description, r.status])).toEqual([
      ['May rent', 'PAID'],
      ['Security deposit', 'RETURNED'],
      ['June rent', 'PAID'],
    ]);
    expect(rows[1]).toMatchObject({
      amountCents: 100_000,
      paidCents: 100_000,
      returnedCents: 100_000,
      balanceCents: 0,
      applied: [],
    });
    expect(balanceCents).toBe(0);
    expect(chargedCents).toBe(685_000);
  });

  it('shows the part that was kept as paid', () => {
    const { rows, balanceCents } = statement(80_000, 20_000);
    expect(rows[1]).toMatchObject({
      status: 'PAID',
      amountCents: 100_000,
      paidCents: 100_000,
      returnedCents: 80_000,
      balanceCents: 0,
    });
    expect(balanceCents).toBe(0);
  });
});

describe('a deposit that was settled', () => {
  const by = { depositReturnId: 'return' };
  const over: RentSchedule = { ...lease, status: 'ENDED', moveOutDate: d('2026-05-31') };
  const { rows, balanceCents } = buildLeaseStatement({
    lease: over,
    charges: [
      rent('2026-05'),
      {
        ...{ id: 'dep', leaseId: 'L1', kind: 'DEPOSIT', amountCents: 100_000, ...by },
        ...{ dueDate: d('2026-05-01'), description: 'setup:deposit:L1' },
      },
      {
        ...{ id: 'door', leaseId: 'L1', kind: 'OTHER', amountCents: 30_000, ...by },
        ...{ dueDate: d('2026-06-20'), description: 'New door' },
      },
    ],
    payments: [
      pay('p', 342_500, '2026-05-01'),
      {
        ...pay('held', 100_000, '2026-05-01', 'deposit:p:return'),
        ...{ status: 'REFUNDED', refundedAt: d('2026-06-20'), ...by },
      },
      { ...pay('kept', 30_000, '2026-06-20', 'kept:return:L1'), ...by },
    ],
    asOf,
  });

  it('says so, and has what was taken off it as paid', () => {
    expect(rows.map((r) => [r.description, r.status, r.chargeId])).toEqual([
      ['May rent', 'PAID', 'c-2026-05'],
      ['Security deposit', 'SETTLED', null],
      ['New door', 'PAID', null],
    ]);
    expect(balanceCents).toBe(0);
  });

  it('comes from the deposit, not from somebody who paid', () => {
    const { applied } = rows[2];
    expect(applied.map(({ paymentId, amountCents }) => [paymentId, amountCents])).toEqual([
      ['kept', 30_000],
    ]);
    for (const providerReference of ['deposit:p:return', 'kept:return:L1']) {
      expect(paymentMethod({ providerReference })).toBe('Deposit');
      expect(describePaymentReference(providerReference)).toBe('Deposit');
    }
  });
});

describe('a charge that a manager changed', () => {
  const changed = (amountCents: number, over: Partial<LedgerCharge> = {}): LedgerCharge => ({
    ...rent('2026-09'),
    amountCents,
    originalCents: 342_500,
    ...over,
  });
  const september = (charge: LedgerCharge, payments: LedgerPayment[] = []) =>
    buildLeaseStatement({ lease, charges: [charge, rent('2026-10')], payments, asOf }).rows[0];

  it('is waived once nothing is left of it, whoever has paid', () => {
    expect(september(changed(0))).toMatchObject({
      status: 'WAIVED',
      amountCents: 0,
      originalCents: 342_500,
      balanceCents: 0,
    });
    const { status, applied } = september(changed(0), [pay('p', 342_500, '2026-09-02')]);
    // The money is there for October.
    expect([status, applied]).toEqual(['WAIVED', []]);
  });

  it('is judged by what is left of it', () => {
    expect(september(changed(100_000))).toMatchObject({ status: 'LATE', balanceCents: 100_000 });
    expect(september(changed(100_000), [pay('p', 100_000, '2026-09-02')]).status).toBe('PAID');
    expect(september(rent('2026-09')).originalCents).toBeNull();
  });

  it('knows what was added by hand', () => {
    expect(september(changed(5_000, { kind: 'OTHER', description: 'Lost key' })).byHand).toBe(true);
    for (const description of ['rent:L1:2026-09', 'late-fee:L1:2026-08', 'setup:deposit:L1'])
      expect(september(changed(5_000, { description })).byHand).toBe(false);
  });
});

describe('scheduled rent', () => {
  const stored = ['2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10'].map((m) =>
    rent(m),
  );

  it('derives the rest of the lease term without duplicating stored months', () => {
    const upcoming = scheduledRent(lease, stored, asOf);
    expect(upcoming.map((c) => c.description)).toEqual(
      ['2026-11', '2026-12', '2027-01', '2027-02', '2027-03', '2027-04'].map((m) => `rent:L1:${m}`),
    );
    expect(upcoming.every((c) => !c.id && c.amountCents === 342_500)).toBe(true);
  });

  it('never invents past months and skips non-active leases', () => {
    expect(scheduledRent(lease, [], asOf).map((c) => c.description)[0]).toBe('rent:L1:2026-11');
    expect(scheduledRent({ ...lease, status: 'ENDED' }, stored, asOf)).toEqual([]);
  });

  it('shows the next rent of a lease that goes on from month to month, and no more', () => {
    const on: RentSchedule = { ...lease, term: 'FIXED_THEN_MONTHLY', endDate: d('2026-08-31') };
    const next = (over: Partial<RentSchedule> = {}, now = asOf) =>
      scheduledRent({ ...on, ...over }, stored, now).map((c) => c.description);
    expect(next()).toEqual(['rent:L1:2026-11']);
    // While it is in its term, that comes first: all of it, and nothing after it.
    expect(next({ endDate: d('2026-12-31') })).toEqual(['rent:L1:2026-11', 'rent:L1:2026-12']);
    expect(next({ endDate: d('2026-10-31') })).toEqual(['rent:L1:2026-11']);
    // Somebody leaves before it, or another lease begins with it.
    expect(next({ moveOutDate: d('2026-10-31') })).toEqual([]);
    expect(next({ moveOutDate: d('2026-11-15') })).toEqual(['rent:L1:2026-11']);
    expect(next({ nextStart: d('2026-11-01') })).toEqual([]);
    expect(next({ term: 'FIXED' })).toEqual([]);
  });
});

describe('payment application and balance', () => {
  it('applies settled payments oldest first and records which payment paid what', () => {
    const charges = [rent('2026-09'), rent('2026-10')];
    const map = applyPayments(charges, [
      pay('p2', 100_000, '2026-10-03'),
      pay('p1', 400_000, '2026-09-02'),
      { ...pay('px', 999_999, '2026-09-05'), status: 'FAILED' },
    ]);
    expect(map.get(charges[0])?.map((a) => [a.paymentId, a.amountCents])).toEqual([
      ['p1', 342_500],
    ]);
    expect(map.get(charges[1])?.map((a) => [a.paymentId, a.amountCents])).toEqual([
      ['p1', 57_500],
      ['p2', 100_000],
    ]);
  });

  it('balance is charges due minus payments; scheduled rent does not count', () => {
    const charges = ['2026-09', '2026-10'].map((m) => rent(m));
    const none = buildLeaseStatement({ lease, charges, payments: [], asOf });
    expect(none.balanceCents).toBe(685_000);
    expect(none.rows.filter((r) => r.status === 'SCHEDULED').length).toBe(6);
    const partial = buildLeaseStatement({
      lease,
      charges,
      payments: [pay('p1', 400_000, '2026-09-02')],
      asOf,
    });
    expect(partial.balanceCents).toBe(285_000);
    const over = buildLeaseStatement({
      lease,
      charges,
      payments: [pay('p1', 700_000, '2026-09-02')],
      asOf,
    });
    expect(over.balanceCents).toBe(-15_000);
  });

  it('uses the sample statuses: Paid, Partially paid, Late, Scheduled', () => {
    const statement = buildLeaseStatement({
      lease: { ...lease, graceDays: 20 },
      charges: ['2026-08', '2026-09', '2026-10'].map((m) => rent(m)),
      payments: [pay('p1', 342_500 + 100_000, '2026-08-02')],
      asOf,
    });
    const byMonth = Object.fromEntries(
      statement.rows.map((r) => [r.dueDate.toISOString().slice(0, 7), r]),
    );
    expect(byMonth['2026-08'].status).toBe('PAID');
    expect(byMonth['2026-09'].status).toBe('LATE');
    expect(byMonth['2026-09'].balanceCents).toBe(242_500);
    expect(byMonth['2026-10'].status).toBe('DUE');
    expect(byMonth['2026-11'].status).toBe('SCHEDULED');
    expect(
      statementStatus({
        amountCents: 1000,
        paidCents: 400,
        dueDate: d('2026-10-10'),
        graceDays: 30,
        asOf,
      }),
    ).toBe('PARTIAL');
  });

  it('formats money with two places and describes generated charges', () => {
    expect(formatMoney(339_500)).toBe('$3,395.00');
    expect(formatMoney(-1_250)).toBe('-$12.50');
    expect(describeCharge({ kind: 'RENT', description: 'rent:L1:2026-10' })).toBe('October rent');
    expect(describeCharge({ kind: 'OTHER', description: 'Pet fee' })).toBe('Pet fee');
  });
});

type FakeLease = {
  id: string;
  status: string;
  startDate: Date;
  endDate: Date;
  monthlyRent: string;
  lateFee: string;
  graceDays: number;
  term: 'FIXED';
  unit: { number: string; isImplicit: boolean; property: { name: string }; leases: [] };
  tenants: { tenant: { id: string; name: string } }[];
  charges: {
    id: string;
    leaseId: string;
    kind: 'RENT';
    amount: string;
    dueDate: Date;
    description: string | null;
  }[];
  payments: [];
};
const fakeLease = (over: Partial<FakeLease>): FakeLease => ({
  id: 'L1',
  status: 'ACTIVE',
  startDate: lease.startDate,
  endDate: lease.endDate,
  monthlyRent: '3425.00',
  lateFee: '50.00',
  graceDays: 5,
  term: 'FIXED',
  unit: { number: '4B', isImplicit: false, property: { name: 'Maple Court' }, leases: [] },
  tenants: [{ tenant: { id: 't1', name: 'Alex Rivera' } }],
  charges: [],
  payments: [],
  ...over,
});

describe('property ledger grouping', () => {
  it('groups by lease term, active first, with charge counts and active tenants', async () => {
    const client = {
      lease: {
        findMany: vi.fn().mockResolvedValue([
          fakeLease({
            id: 'OLD',
            status: 'ENDED',
            startDate: d('2025-05-01'),
            endDate: d('2026-04-30'),
            tenants: [{ tenant: { id: 't0', name: 'Old Tenant' } }],
            charges: [
              {
                id: 'o1',
                leaseId: 'OLD',
                kind: 'RENT',
                amount: '3000.00',
                dueDate: d('2025-05-01'),
                description: 'rent:OLD:2025-05',
              },
            ],
          }),
          fakeLease({
            charges: [
              {
                id: 'c1',
                leaseId: 'L1',
                kind: 'RENT',
                amount: '3425.00',
                dueDate: d('2026-10-01'),
                description: 'rent:L1:2026-10',
              },
            ],
          }),
        ]),
      },
    } as unknown as PrismaClient;
    const ledger = await loadPropertyLedger('org1', { propertyId: 'P1' }, asOf, client);
    expect(ledger.groups.map((g) => [g.leaseId, g.active, g.label])).toEqual([
      ['L1', true, 'Oct 2026 – Apr 2027'],
      ['OLD', false, 'May 2025'],
    ]);
    expect(ledger.groups[0].rows).toHaveLength(7); // 1 stored + 6 scheduled
    expect(ledger.groups[1].rows).toHaveLength(1);
    expect(ledger.tenants.map((t) => t.name)).toEqual(['Alex Rivera']);
    expect(ledger.balanceCents).toBe(342_500);
    const where = (client.lease.findMany as ReturnType<typeof vi.fn>).mock.calls[0][0].where;
    expect(where.organizationId).toBe('org1');
    expect(where.unit).toEqual({ propertyId: 'P1' });
  });
});

describe('createCharge', () => {
  const base = {
    organizationId: 'org1',
    propertyId: 'P1',
    leaseId: 'L1',
    kind: 'OTHER',
    description: 'Pet fee',
    dueDate: d('2026-10-20'),
    amountCents: 15_000,
  };
  const clientWith = (found: unknown) => {
    const create = vi.fn().mockResolvedValue({ id: 'new1' });
    const findFirst = vi.fn().mockResolvedValue(found);
    return {
      client: { lease: { findFirst }, charge: { create } } as unknown as PrismaClient,
      create,
      findFirst,
    };
  };

  it('scopes the lease lookup to organization, property and unit before writing', async () => {
    const { client, create, findFirst } = clientWith({ id: 'L1' });
    await expect(createCharge({ ...base, unitId: 'U1' }, client)).resolves.toEqual({
      chargeId: 'new1',
    });
    expect(findFirst.mock.calls[0][0].where).toMatchObject({
      id: 'L1',
      organizationId: 'org1',
      unit: { propertyId: 'P1', id: 'U1' },
    });
    expect(create.mock.calls[0][0].data).toMatchObject({
      organizationId: 'org1',
      leaseId: 'L1',
      kind: 'OTHER',
      amount: '150.00',
      description: 'Pet fee',
    });
  });

  it('writes nothing when the lease is outside the organization, property or unit', async () => {
    const { client, create } = clientWith(null);
    await expect(createCharge(base, client)).rejects.toThrow('Lease not found');
    expect(create).not.toHaveBeenCalled();
  });

  it('rejects bad input without touching the database', async () => {
    const { client, create, findFirst } = clientWith({ id: 'L1' });
    for (const bad of [
      { amountCents: 0 },
      { amountCents: -5 },
      { amountCents: 1.5 },
      { description: '   ' },
      { description: 'rent:L1:2026-11' },
      { description: 'Late-Fee:L1:2026-11' },
      { kind: 'RENT' },
      { dueDate: new Date('nope') },
    ])
      await expect(createCharge({ ...base, ...bad }, client)).rejects.toBeInstanceOf(
        ChargeInputError,
      );
    expect(findFirst).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(isReservedDescription('Pet rent: extra')).toBe(false);
  });
});

describe('short charge descriptions', () => {
  it('names the charge without the property or unit', () => {
    expect(describeCharge({ kind: 'RENT', description: 'rent:L1:2026-08' })).toBe('August rent');
    expect(describeCharge({ kind: 'RENT', description: 'prorated:L1:2026-05-10' })).toBe(
      'Prorated May rent',
    );
    expect(describeCharge({ kind: 'LATE_FEE', description: 'late-fee:L1:2026-08' })).toBe(
      'August late fee',
    );
    expect(describeCharge({ kind: 'DEPOSIT', description: 'setup:deposit:L1' })).toBe(
      'Security deposit',
    );
    expect(describeCharge({ kind: 'OTHER', description: 'setup:move-in-fee:L1' })).toBe(
      'Move-in fee',
    );
    expect(describeCharge({ kind: 'OTHER', description: null })).toBe('Fee');
  });

  it('keeps the stored de-duplication key untouched', () => {
    const [row] = buildLeaseStatement({
      lease,
      charges: [
        {
          id: 'c1',
          leaseId: 'L1',
          kind: 'RENT',
          amountCents: 100,
          dueDate: d('2026-10-01'),
          description: 'rent:L1:2026-10',
        },
      ],
      payments: [],
      asOf,
    }).rows;
    expect(row.description).toBe('October rent');
    expect(
      scheduledRent(
        lease,
        [
          {
            leaseId: 'L1',
            kind: 'RENT',
            amountCents: 100,
            dueDate: d('2026-11-01'),
            description: 'rent:L1:2026-11',
          },
        ],
        asOf,
      ).map((c) => c.description),
    ).not.toContain('rent:L1:2026-11');
  });
});

describe('periodLabel', () => {
  const term = {
    startDate: d('2026-01-01'),
    endDate: d('2026-12-31'),
    term: 'FIXED' as const,
  };
  const rows = (...dates: string[]) => dates.map((x) => ({ dueDate: d(x) }));
  it('uses the lease term only when the listed charges span it', () => {
    expect(periodLabel(term, rows('2026-01-01', '2026-06-01', '2026-12-01'))).toBe(
      'Jan 2026 – Dec 2026',
    );
  });
  it('uses the range of listed charges otherwise', () => {
    expect(periodLabel(term, rows('2026-08-01', '2026-12-01'))).toBe('Aug 2026 – Dec 2026');
    expect(periodLabel(term, rows('2026-08-01'))).toBe('Aug 2026');
  });
  it('does not stop at an end date the charges go beyond', () => {
    const all = rows('2026-01-01', '2026-12-01', '2027-02-01');
    expect(periodLabel(term, all)).toBe('Jan 2026 – Dec 2026');
    const on = { ...term, term: 'FIXED_THEN_MONTHLY' as const };
    expect(periodLabel(on, all)).toBe('Jan 2026 – Feb 2027');
    expect(periodLabel(on, all.slice(0, 2))).toBe('Jan 2026 – Dec 2026');
  });
  it('falls back to the term with no charges', () => {
    expect(periodLabel(term, [])).toBe('Jan 2026 – Dec 2026');
  });
});

describe('summarizeUnits', () => {
  const row = (status: 'PAID' | 'LATE' | 'DUE' | 'SCHEDULED', due: string, balance: number) =>
    ({ status, dueDate: d(due), balanceCents: balance }) as LedgerGroup['rows'][number];
  const group = (over: Partial<LedgerGroup>): LedgerGroup => ({
    leaseId: 'L',
    label: '',
    unitId: 'U',
    unitLabel: '1',
    balanceCents: 0,
    lastPayment: null,
    singleUnit: false,
    active: true,
    tenants: [{ id: 't', name: 'T', initials: 'T' }],
    rows: [],
    payments: [],
    ...over,
  });
  it('sorts late units first, picks the next unpaid charge and totals balances', () => {
    const { units, totalBalanceCents, endedBalanceCents } = summarizeUnits([
      group({
        leaseId: 'A',
        unitId: 'UA',
        unitLabel: '1',
        balanceCents: 0,
        rows: [row('PAID', '2026-10-01', 0), row('SCHEDULED', '2026-11-01', 100)],
      }),
      group({
        leaseId: 'B',
        unitId: 'UB',
        unitLabel: '2',
        balanceCents: 100,
        rows: [row('LATE', '2026-10-01', 100), row('SCHEDULED', '2026-11-01', 100)],
      }),
      group({
        leaseId: 'C',
        unitId: 'UC',
        unitLabel: '10',
        balanceCents: 50,
        rows: [row('DUE', '2026-10-15', 50)],
      }),
      group({ leaseId: 'OLD', unitId: 'UD', unitLabel: '3', active: false, balanceCents: 999 }),
    ]);
    // The ended-only unit stays listed (last) but its balance never joins the active total.
    expect(units.map((u) => [u.unitLabel, u.status])).toEqual([
      ['2', 'LATE'],
      ['10', 'DUE'],
      ['1', 'CURRENT'],
      ['3', 'ENDED'],
    ]);
    expect(units[0].nextDue).toEqual({ dueDate: d('2026-11-01'), amountCents: 100 });
    expect(units[1].nextDue?.amountCents).toBe(50);
    expect(units[3]).toMatchObject({
      leaseId: 'OLD',
      balanceCents: 0,
      endedBalanceCents: 999,
      nextDue: null,
    });
    expect(totalBalanceCents).toBe(150);
    expect(endedBalanceCents).toBe(999);
  });

  it('keeps one row per unit when two active terms share it', () => {
    const { units, totalBalanceCents } = summarizeUnits([
      group({
        leaseId: 'NEXT',
        unitId: 'U1',
        balanceCents: 0,
        rows: [row('SCHEDULED', '2027-01-01', 100)],
      }),
      group({
        leaseId: 'NOW',
        unitId: 'U1',
        balanceCents: 100,
        rows: [row('LATE', '2026-10-01', 100)],
      }),
      group({ leaseId: 'PAST', unitId: 'U1', active: false, balanceCents: -20 }),
    ]);
    expect(units).toHaveLength(1);
    expect(units[0]).toMatchObject({
      status: 'LATE',
      balanceCents: 100,
      endedBalanceCents: -20,
      activeLeaseCount: 2,
      endedLeaseCount: 1,
    });
    expect(units[0].nextDue).toEqual({ dueDate: d('2027-01-01'), amountCents: 100 });
    expect(totalBalanceCents).toBe(100);
  });
});
