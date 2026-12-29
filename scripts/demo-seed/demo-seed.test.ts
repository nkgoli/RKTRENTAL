import { describe, expect, it } from 'vitest';
import { computeBalance, rentDueDate, rentKey, type LedgerCharge, type LedgerPayment } from '../../src/lib/ledger/core';
import { assessLateFee } from '../../src/lib/ledger/late-fees';
import { assertDemoTarget } from './guard';
import { assertNoLeaseOverlap, planPortfolio, properties } from './plan';
import { planNext } from './next';
import { planApplications } from './applications';
import { planMessages } from './messages';

const today = new Date('2026-10-16T00:00:00.000Z');

describe('demo seed', () => {
  it('produces deterministic multi-year data with the original properties', () => {
    const first = planPortfolio(42, today);
    expect(planPortfolio(42, today)).toEqual(first);
    expect(planPortfolio(43, today)).not.toEqual(first);
    expect(properties.map((property) => property.name)).toEqual(expect.arrayContaining([
      '18 Elm Street', 'Maple Court', 'Cedar Row Townhomes', 'Harbor View Lofts',
    ]));
    expect(first.units.length).toBeGreaterThanOrEqual(60);
    expect(first.units.length).toBeLessThanOrEqual(80);
    expect(first.leases.length).toBeGreaterThan(first.units.length * 4);
    const renewals = first.leases.filter((lease) => lease.renewal);
    expect(renewals.length).toBeGreaterThan(20);
    for (const lease of renewals) {
      const prior = first.leases.find((candidate) => candidate.unitId === lease.unitId && candidate.cycle === lease.cycle - 1)!;
      expect(lease.tenantId).toBe(prior.tenantId);
      expect(lease.rentCents / prior.rentCents).toBeGreaterThanOrEqual(1.0199);
      expect(lease.rentCents / prior.rentCents).toBeLessThanOrEqual(1.0601);
    }
  });

  it('never overlaps leases in any unit, including drafts', () => {
    const plan = planPortfolio(42, today);
    expect(() => assertNoLeaseOverlap(plan.leases)).not.toThrow();
    expect(() => assertNoLeaseOverlap([plan.leases[0]!, { ...plan.leases[0]!, id: 'overlap' }])).toThrow(/Overlapping/);
  });

  it('plans stable households for turnovers and open vacancies', () => {
    const portfolio = planPortfolio(42, today);
    const first = planApplications(42, today, portfolio.units, portfolio.leases, portfolio.tenants);
    expect(planApplications(42, today, portfolio.units, portfolio.leases, portfolio.tenants)).toEqual(first);
    expect(first.groups.length).toBeGreaterThan(200);
    expect(first.groups.every((group) => group.applicantIds.length >= 1 && group.applicantIds.length <= 3)).toBe(true);
    for (const group of first.groups) {
      expect(group.applicantIds.every((id) =>
        first.applications.find((row) => row.id === id)?.applicationGroupId === group.id)).toBe(true);
      if (!group.nextLeaseId || !group.id.endsWith('-approved')) continue;
      const lease = portfolio.leases.find((candidate) => candidate.id === group.nextLeaseId)!;
      const tenant = portfolio.tenants.find((candidate) => candidate.id === lease.tenantId)!;
      expect(group.applicantIds.map((id) => first.applications.find((row) => row.id === id)?.applicantEmail))
        .toEqual([tenant.email]);
    }
  });

  it('has told everybody else once somebody has moved in', () => {
    const { units, leases, tenants } = planPortfolio(42, today);
    const { groups, applications } = planApplications(42, today, units, leases, tenants);
    const leaseOf = new Map(groups.map((group) => [group.id, leases.find(({ id }) => id === group.nextLeaseId)]));
    const waiting = applications.filter(({ status }) => status !== 'APPROVED' && status !== 'DECLINED');
    expect(waiting.length).toBeGreaterThan(0);
    for (const { applicationGroupId } of waiting) {
      const lease = leaseOf.get(applicationGroupId!);
      expect(!lease || lease.startDate > today).toBe(true);
    }
    for (const { status, applicantName, declineLetter } of applications) {
      if (status !== 'DECLINED') expect(declineLetter).toBeUndefined();
      else expect(declineLetter).toMatchObject({ to: applicantName, reasons: ['rented'] });
    }
  });

  it('has a home at each step to its next tenants, and leases on their way to be renewed', () => {
    const next = planNext(planPortfolio(42, today));
    expect(planNext(planPortfolio(42, today))).toEqual(next);
    expect(new Set(next.steps.values())).toEqual(new Set([
      'listed', 'applied', 'chosen', 'lease', 'moving', 'ending', 'offered']));
    // Nothing else than a lease that is being written is a draft.
    const drafts = next.leases.filter((lease) => lease.status === 'DRAFT');
    expect(drafts.length).toBeGreaterThan(1);
    expect(drafts.every((lease) => next.steps.get(lease.unitId) === 'lease')).toBe(true);
    expect(new Set(next.tenants.map((tenant) => tenant.id)))
      .toEqual(new Set(next.leases.map((lease) => lease.tenantId)));
    expect(() => assertNoLeaseOverlap(next.leases)).not.toThrow();
    for (const { leaseId, rentCents } of next.offers) {
      const lease = next.leases.find((candidate) => candidate.id === leaseId)!;
      expect(lease.status).toBe('ACTIVE');
      expect(rentCents).toBeGreaterThan(lease.rentCents);
      expect(next.leaving.has(leaseId)).toBe(false);
    }

    const { groups, applications } = planApplications(42, today, next.units, next.leases, next.tenants, next.steps);
    const open = new Set(groups.filter((group) => group.open).map((group) => group.id));
    const wants = (unitId: string) => applications
      .filter((row) => row.unitId === unitId && open.has(row.applicationGroupId!))
      .map((row) => row.status).sort();
    for (const [unitId, step] of next.steps) {
      if (step === 'listed') expect(wants(unitId)).toEqual([]);
      if (step === 'applied') expect(wants(unitId)).toEqual(['REVIEW', 'REVIEW', 'SCREENING']);
      if (step === 'chosen') expect(wants(unitId)).toEqual(['APPROVED', 'REVIEW']);
    }
    expect(applications.every((row) => row.phone && Number(row.monthlyIncome) > 0 && row.moveInDate)).toBe(true);
  });

  it('has people who write to each other, whichever day it is made on', () => {
    // Leases that end today are still running late in the evening.
    for (const day of ['2027-01-01T00:20:00.000Z', '2027-03-18T12:00:00.000Z', '2027-07-31T23:50:00.000Z']
      .map((time) => new Date(time))) {
      const next = planNext(planPortfolio(42, day));
      const { messages, logins } = planMessages(next, day);
      expect(messages).toHaveLength(14);
      expect(messages.every(({ at }) => at < day)).toBe(true);
      const living = new Set(next.leases
        .filter((lease) => lease.status === 'ACTIVE' && lease.startDate <= day)
        .map((lease) => lease.tenantId));
      const writers = messages.filter(({ asks }) => asks).map(({ to }) => 'tenant' in to && to.tenant);
      expect(writers.every((tenant) => tenant && living.has(tenant))).toBe(true);
      // Two of the last words wait for an answer, and only who has a login can write.
      expect(messages.filter(({ asks, seen }) => asks && !seen)).toHaveLength(2);
      const known = writers[0];
      expect(writers.every((tenant) => tenant === known || logins.includes(tenant as string))).toBe(true);
      expect(logins).not.toContain(known);
      expect(new Set(logins).size).toBe(logins.length);
      // Somebody else gets theirs by email.
      const told = messages.flatMap(({ to }) => ('tenant' in to ? to.tenant : []));
      expect(new Set(told.filter((tenant) => tenant !== known && !logins.includes(tenant))).size).toBe(1);
      const [building] = messages.filter(({ to }) => 'building' in to);
      expect((building!.seen as string[]).every((tenant) => logins.includes(tenant) || tenant === known)).toBe(true);
    }
  });

  it('uses ledger rules for fees and reconciled balances', () => {
    const leaseId = 'lease-1';
    const due = rentDueDate('2026-09', 3);
    const charge: LedgerCharge = { leaseId, kind: 'RENT', amountCents: 180000, dueDate: due,
      description: rentKey(leaseId, '2026-09') };
    const decision = assessLateFee({ id: leaseId, startDate: due,
      endDate: new Date('2027-08-31T00:00:00.000Z'), monthlyRentCents: 180000,
      lateFeeCents: 7500, graceDays: 5, rentDueDay: 3, steps: null, extras: [], status: 'ACTIVE', term: 'FIXED', state: 'FL' },
    '2026-09', [charge], [], new Date('2026-09-10T00:00:00.000Z'));
    expect(decision.eligible).toBe(true);
    if (!decision.eligible) return;
    const payment: LedgerPayment = { leaseId, amountCents: 90000, status: 'SUCCEEDED', paidAt: today };
    const balance = computeBalance([charge, decision.fee], [payment]);
    expect(balance.chargedCents).toBe(balance.paidCents + balance.outstandingCents);
    expect(balance.outstandingCents).toBe(97500);
  });

  it('refuses production and non-demo targets unless explicitly forced', () => {
    const local = 'postgresql://user:pass@localhost:5432/rocketrental';
    const remote = 'postgresql://user:pass@database.example.com:5432/live';
    expect(() => assertDemoTarget('production', local, true)).toThrow(/production/);
    expect(() => assertDemoTarget('development', remote, false)).toThrow(/Refusing/);
    expect(() => assertDemoTarget('development', remote, true)).not.toThrow();
    expect(() => assertDemoTarget('development', local, false)).not.toThrow();
  });
});
