import { describe, expect, it } from 'vitest';
import { reminderContent, type ReminderLease } from '@/lib/notifications/reminder-content';

const d = (day: string) => new Date(`${day}T00:00:00.000Z`);
const now = new Date('2026-10-21T12:00:00.000Z');
const home = {
  ...{ number: '4B', isImplicit: false, propertyId: 'P1' },
  property: { name: 'Maple Court', organization: { name: 'Harbor Homes' } },
};

/** Rent for October and November, with more time to pay it or not. */
const content = (october: string | null, november: string | null = null, over: object = {}) => {
  const rent = (month: string, payBy: string | null) => ({
    ...{ id: month, leaseId: 'L1', kind: 'RENT', amount: '1000.00', originalAmount: null },
    ...{ dueDate: d(`${month}-01`), payBy: payBy && d(payBy), description: `rent:L1:${month}` },
  });
  const lease = {
    ...{ id: 'L1', unitId: 'U1', status: 'ACTIVE', term: 'FIXED', graceDays: 3, rentSteps: null },
    ...{ startDate: d('2026-10-01'), endDate: d('2027-09-30'), moveOutDate: null },
    unit: home,
    tenants: [
      {
        tenantId: 'T1',
        tenant: {
          ...{ id: 'T1', name: 'Dana Ortiz', email: 'dana@example.test', user: null },
          ...{ emailRemindersEnabled: true, updatedAt: d('2026-10-01') },
        },
      },
    ],
    charges: [rent('2026-10', october), rent('2026-11', november)],
    payments: [],
    ...over,
  };
  return reminderContent(lease as unknown as ReminderLease, 'EMAIL', now);
};

describe('the letter a reminder starts out as', () => {
  const letter = (over: object = {}) => content(null, null, over).snapshot.recipients[0];

  it('says what is overdue, and is signed by the landlord', () => {
    const { subject, body } = letter();
    expect(subject).toBe('Payment reminder for Maple Court 4B');
    expect(body.split('\n\n')).toEqual([
      'Hello Dana Ortiz,',
      '$1,000 is overdue for Maple Court 4B.',
      'If you have already paid, please let us know.',
      'Harbor Homes',
    ]);
  });

  it('names money that is on its way, and a house without a number', () => {
    const sent = { id: 'P1', status: 'PENDING', amount: '250.50', createdAt: d('2026-10-20') };
    const { subject, body } = letter({
      payments: [sent],
      unit: { ...home, number: '1', isImplicit: true },
    });
    expect(subject).toBe('Payment reminder for Maple Court');
    expect(body).toContain(
      '\n\n$1,000 is overdue for Maple Court. A payment of $250.50 is on its way.\n\n',
    );
  });
});

describe('a reminder by text', () => {
  /** Rent of October, for a tenant with this number, or whose login has it. */
  const texts = (phone: string | null, login: string | null = null) => {
    const lease = {
      ...{ id: 'L1', unitId: 'U1', status: 'ACTIVE', term: 'FIXED', graceDays: 3, rentSteps: null },
      ...{ startDate: d('2026-10-01'), endDate: d('2027-09-30'), moveOutDate: null },
      unit: home,
      tenants: [
        {
          tenantId: 'T1',
          tenant: {
            ...{ id: 'T1', name: 'Dana Ortiz', phone, user: login && { phone: login } },
            ...{ smsRemindersEnabled: true, updatedAt: d('2026-10-01') },
          },
        },
      ],
      charges: [
        {
          ...{ id: 'C1', leaseId: 'L1', kind: 'RENT', amount: '1000.00', originalAmount: null },
          ...{ dueDate: d('2026-10-01'), payBy: null, description: 'rent:L1:2026-10' },
        },
      ],
      payments: [],
    };
    const { recipients, excluded } = reminderContent(
      lease as unknown as ReminderLease,
      'SMS',
      now,
    ).snapshot;
    return [recipients.map(({ recipient }) => recipient), excluded.map(({ reason }) => reason)];
  };

  it('goes to a number however it was typed', () => {
    expect(texts('(512) 555-0147')).toEqual([['+15125550147'], []]);
    expect(texts('+15125550147')).toEqual([['+15125550147'], []]);
    expect(texts(null, '512 555 0199')).toEqual([['+15125550199'], []]);
  });

  it('goes nowhere without a whole number', () => {
    expect(texts('555-0147')).toEqual([[], ['INVALID_CONTACT']]);
    expect(texts(null)).toEqual([[], ['INVALID_CONTACT']]);
  });
});

describe('a reminder of rent with more time to pay', () => {
  it('says the day by which it could be paid', () => {
    const asked = (october: string | null) =>
      content(october).snapshot.charges.map(({ id, dueDate }) => [id, dueDate]);
    expect(asked(null)).toEqual([['2026-10', '2026-10-01']]);
    expect(asked('2026-10-12')).toEqual([['2026-10', '2026-10-12']]);
    expect(asked('2026-10-25')).toEqual([]);
  });

  it('has to be looked at again once somebody gets more time, also for other rent', () => {
    const [before, after] = [content(null), content(null, '2026-11-10')];
    expect(after.snapshot).toEqual(before.snapshot);
    expect(after.fingerprint).not.toBe(before.fingerprint);
  });
});
