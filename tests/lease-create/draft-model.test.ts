import { describe, expect, it } from 'vitest';
import { agreementOf } from '@/lib/lease-create/agreement';
import { coerceDraft, savedSteps, settle } from '@/lib/lease-create/draft-model';
import { feesFromDraft, startingFees } from '@/lib/lease-create/fees';
import { onlyOccupants } from '@/lib/lease-create/format';
import { withColumns } from '@/lib/lease-create/lease-terms';
import { renewalDefaults } from '@/lib/lease-create/start';
import { LEASE_FIELDS } from '@/lib/lease-create/fields';
import { STEP, emptyDraft, type WizardDraft } from '@/lib/lease-create/types';
import {
  endDateFor,
  endOptionDates,
  hasOverlap,
  parseWizardTerms,
  suggestedEndDate,
  validateAgreement,
  validatePeople,
  validateReview,
  validateStep,
  validateTerms,
  withResolvedEnd,
} from '@/lib/lease-create/validation';
import { VALUE_SOURCES, withLeaseValue } from '@/lib/lease-create/value-sources';
import { parseLeaseDate } from '@/lib/leases/core';
import { smallLease } from './small-lease';

const day = (value: string) => parseLeaseDate(value)!;
const iso = (date: Date | null) => date?.toISOString().slice(0, 10);

const ready = (overrides: Partial<WizardDraft> = {}) =>
  settle(
    emptyDraft({
      unitId: 'unit',
      propertyAddress: '25 Oak Avenue, Unit 3A, Austin, TX 78701',
      propertyState: 'TX',
      tenantIds: ['ana'],
      primaryTenantId: 'ana',
      tenantNames: 'Ana Ruiz',
      lessorName: 'Harbor Homes LLC',
      lessorAddress: '100 Main Street',
      startDate: '2027-03-01',
      monthlyRent: '1500',
      deposit: '1500',
      template: smallLease(),
      ...overrides,
    }),
  );
const wording = (draft: WizardDraft) =>
  agreementOf(draft)!
    .terms.filter((term) => term.included)
    .map((term) => term.body)
    .join('\n');

describe('lease term dates', () => {
  it('says what happens at the end date', () => {
    const term = (overrides: Partial<WizardDraft>) => parseWizardTerms(ready(overrides))?.term;
    expect(term({ options: ['auto-renew'] })).toBe('FIXED_THEN_MONTHLY');
    expect(term({ options: [] })).toBe('FIXED');
    // There is no end date then for anything to happen at.
    expect(term({ endOption: 'month-to-month', options: [] })).toBe('MONTHLY');
    expect(term({ endOption: 'month-to-month', options: ['auto-renew'] })).toBe('MONTHLY');
  });

  it.each([
    ['2027-05-01', 'full-year', '2028-04-30'],
    ['2027-05-15', 'full-year', '2028-05-14'],
    ['2027-03-01', 'full-year', '2028-02-29'],
    ['2028-02-29', 'full-year', '2029-02-28'],
    ['2027-05-15', 'month-to-month', '2027-05-31'],
    ['2028-02-10', 'month-to-month', '2028-02-29'],
    ['2027-12-31', 'month-to-month', '2027-12-31'],
  ] as const)('%s %s ends %s', (start, option, end) => {
    expect(iso(endDateFor(day(start), option, null))).toBe(end);
  });

  it.each([
    ['2027-05-01', 5, '2027-05-31'],
    ['2027-05-15', 20, '2027-05-31'],
    // What the first payment covers is never cut short.
    ['2027-05-05', 5, '2027-06-04'],
    ['2027-05-15', 5, '2027-06-04'],
  ])(
    'month to month from %s with rent on day %s closes its first month on %s',
    (from, due, end) => {
      expect(iso(endDateFor(day(from), 'month-to-month', null, due))).toBe(end);
      expect(endOptionDates(from, due).monthToMonth).toBe(end);
    },
  );

  it('uses the date typed for a custom end, and nothing until one is typed', () => {
    expect(iso(endDateFor(day('2027-05-01'), 'custom', day('2027-09-30')))).toBe('2027-09-30');
    expect(endDateFor(day('2027-05-01'), 'custom', null)).toBeNull();
    expect(endOptionDates('2027-05-01')).toEqual({
      fullYear: '2028-04-30',
      monthToMonth: '2027-05-31',
    });
    expect(endOptionDates('not a date')).toEqual({ fullYear: '', monthToMonth: '' });
    expect(iso(suggestedEndDate(day('2027-01-01'), 'fixed'))).toBe('2027-12-31');
  });

  it('follows the chosen option', () => {
    const base = emptyDraft({ startDate: '2027-05-01', customEndDate: '2027-11-30' });
    expect(withResolvedEnd({ ...base, endOption: 'month-to-month' })).toMatchObject({
      endDate: '2027-05-31',
      leaseType: 'month-to-month',
    });
    expect(withResolvedEnd({ ...base, endOption: 'custom' })).toMatchObject({
      endDate: '2027-11-30',
      leaseType: 'fixed',
    });
  });

  it('treats adjacent terms as free and shared days as taken', () => {
    const existing = [{ startDate: day('2026-01-01'), endDate: day('2026-12-31') }];
    expect(hasOverlap({ startDate: day('2027-01-01'), endDate: day('2027-12-31') }, existing)).toBe(
      false,
    );
    expect(hasOverlap({ startDate: day('2026-12-31'), endDate: day('2027-12-31') }, existing)).toBe(
      true,
    );
  });
});

describe('what each step needs', () => {
  it('accepts a finished lease', () => {
    expect(validateReview(ready())).toEqual({});
  });

  it.each<[number, Partial<WizardDraft>, string]>([
    [STEP.term, { startDate: '' }, 'startDate'],
    [STEP.term, { endOption: 'custom', customEndDate: '2027-02-01' }, 'endDate'],
    [STEP.term, { renewalNoticeDays: 0 }, 'renewalNoticeDays'],
    [STEP.rent, { monthlyRent: '0' }, 'monthlyRent'],
    [STEP.rent, { deposit: 'abc' }, 'deposit'],
    [STEP.rent, { graceDays: 40 }, 'graceDays'],
    [STEP.rent, { lateFee: 'x' }, 'lateFee'],
    [STEP.rent, { moveInFeeEnabled: true }, 'moveInFee'],
    [STEP.rent, { returnedPaymentFee: 'x' }, 'returnedPaymentFee'],
    [STEP.people, { tenantIds: [] }, 'tenantIds'],
    [STEP.people, { primaryTenantId: 'other' }, 'primaryTenantId'],
    [STEP.people, { lessorName: ' ' }, 'lessorName'],
    [STEP.people, { lessorAddress: '' }, 'lessorAddress'],
    [STEP.people, { lessorEmail: 'office' }, 'lessorEmail'],
    [
      STEP.details,
      { options: ['pets-allowed'], petDepositEnabled: true, petDeposit: '0' },
      'petDeposit',
    ],
    [STEP.agreement, { template: null }, 'agreement'],
    [
      STEP.agreement,
      { termOverrides: { home: { body: 'Pay rent at {{payment_place}}.' } } },
      'blanks',
    ],
    [
      STEP.agreement,
      {
        termOverrides: {
          rent: { body: 'Rent is $1,400 per month.' },
          more: { section: 'CLAUSE', title: 'Rent', body: 'Rent is {{monthly_rent}} per month.' },
        },
      },
      'conflicts',
    ],
  ])('step %i with %j reports %s', (step, change, field) => {
    const draft = ready(change);
    expect(Object.keys(validateStep(step, draft))).toEqual([field]);
    expect(validateReview(draft)).toHaveProperty(field);
  });

  it('only asks for fees that are on', () => {
    expect(validateStep(STEP.rent, ready({ lateFeeEnabled: false, lateFee: 'x' }))).toEqual({});
    expect(validateStep(STEP.details, ready({ petDepositEnabled: true, petDeposit: '' }))).toEqual(
      {},
    );
  });

  it('does not let a renewal start before the current lease ends', () => {
    expect(validateTerms(ready(), { renewalSourceEnd: day('2027-06-30') }).startDate).toContain(
      'after the current lease ends',
    );
  });

  it('names what is missing in the wording', () => {
    const blank = (body: string) => validateAgreement(ready({ termOverrides: { rent: { body } } }));
    expect(blank('Pay at {{payment_place}}.').blanks).toBe('Missing: Payment place.');
    expect(blank('{{a_a}} {{b_b}} {{c_c}} {{d_d}}').blanks).toBe('4 blanks to fill.');
  });
});

describe('choices that depend on each other', () => {
  it('has no pet deposit without pets', () => {
    const on = ready({ options: ['pets-allowed'], petDepositEnabled: true, petDeposit: '300' });
    expect(feesFromDraft(on).petDepositCents).toBe(30000);
    const off = settle({ ...on, options: [] });
    expect(feesFromDraft(off).petDepositCents).toBe(0);
    expect(wording(off)).not.toContain('pet deposit');
  });

  it('has one payer for each utility', () => {
    const draft = ready({
      tenantUtilities: ['Water', 'Gas'],
      landlordUtilities: ['Water', 'Trash'],
    });
    expect(draft.landlordUtilities).toEqual(['Trash']);
  });

  it('charges only the increase over deposits already held', () => {
    const held = ready({ deposit: '1600', heldDeposit: '1500' });
    expect(feesFromDraft(held).depositCents).toBe(10000);
    expect(feesFromDraft({ ...held, deposit: '1400' }).depositCents).toBe(0);
  });
});

describe('values the lease keeps itself', () => {
  it('has a source for every lease field', () => {
    const lease = LEASE_FIELDS.filter((field) => field.source === 'lease').map(
      (field) => field.key,
    );
    expect(lease.filter((key) => !VALUE_SOURCES[key])).toEqual(['property_address']);
  });

  it('cannot be contradicted by a typed value', () => {
    const draft = ready({
      placeholderValues: { monthly_rent: '$900', property_address: 'Elsewhere' },
    });
    expect(wording(draft)).toContain('Rent is $1,500.00 per month.');
    expect(wording(draft)).toContain('25 Oak Avenue');
  });

  it('are changed where they are kept', () => {
    const draft = ready();
    expect(withLeaseValue(draft, 'monthly_rent', '1650')).toEqual({ monthlyRent: '1650' });
    expect(withLeaseValue(draft, 'landlord_name', 'Bay Homes')).toEqual({
      lessorName: 'Bay Homes',
    });
    expect(withLeaseValue(draft, 'approved_pets', 'one cat')).toEqual({
      placeholderValues: { approved_pets: 'one cat' },
    });
    expect(withLeaseValue(draft, 'tenant_names', 'Someone')).toBeNull();
    expect(withLeaseValue(draft, 'property_address', 'Elsewhere')).toBeNull();
  });

  it('say the home is in a flood area when it is marked so', () => {
    const template = smallLease([
      {
        id: 'flood',
        section: 'DISCLOSURE',
        title: 'Flood',
        body: 'The home is {{flood_zone_status}}.',
        order: 9,
        required: false,
        includeWhen: 'ALWAYS',
      },
    ]);
    const typed = { flood_zone_status: 'not in a flood hazard area' };
    expect(wording(ready({ template, placeholderValues: typed }))).toContain('is not in a flood');
    expect(wording(ready({ template, placeholderValues: typed, floodZone: true }))).toContain(
      'is in a flood',
    );
  });
});

describe('drafts saved before the agreement was one document', () => {
  const old = (more: object) => ({ startDate: '2027-05-01', template: smallLease(), ...more });

  it('rebuilds a complete draft from partial or hostile JSON', () => {
    expect(
      coerceDraft({
        startDate: '2027-05-01',
        endOption: 'month-to-month',
        tenantIds: ['a', 7, 'b'],
        options: 'pets-allowed',
        graceDays: '3',
        monthlyRent: 1850,
        template: { id: 'x', items: [{ title: 4 }, 'no'] },
        termOverrides: { a: 'no', b: { section: 'NOWHERE', title: 'T' } },
      }),
    ).toMatchObject({
      flow: 2,
      endDate: '2027-05-31',
      leaseType: 'month-to-month',
      tenantIds: ['a', 'b'],
      options: [],
      graceDays: 3,
      monthlyRent: '',
      lateFeeEnabled: true,
      termOverrides: { b: { title: 'T' } },
    });
    for (const nothing of [null, undefined, 'x', [], 7])
      expect(coerceDraft(nothing)).toEqual(emptyDraft());
  });

  it('turns typed clauses and rules into clauses of the lease', () => {
    const draft = coerceDraft(
      old({ customClause: ' No boats. ', customRules: 'Quiet after 10 pm.' }),
    );
    const added = agreementOf(draft)!.terms.filter((term) => term.id.startsWith('custom-'));
    expect(
      added.map(({ section, title, body, included }) => [section, title, body, included]),
    ).toEqual([
      ['CLAUSE', 'Additional terms', 'No boats.', true],
      ['RULE', 'Additional rules', 'Quiet after 10 pm.', true],
    ]);
    expect(coerceDraft(JSON.parse(JSON.stringify(draft)))).toEqual(draft);
  });

  it('keeps values typed into the wording', () => {
    const draft = coerceDraft(
      old({
        placeholderValues: { landlord_phone: '555 0100', quiet_hours: '10 to 7' },
        lessorName: 'Kept',
      }),
    );
    expect(draft).toMatchObject({ lessorPhone: '555 0100', lessorName: 'Kept' });
    expect(draft.placeholderValues.quiet_hours).toBe('10 to 7');
  });

  it('keeps the pet deposit and the sublet choice', () => {
    const draft = coerceDraft(
      old({ petDepositEnabled: true, petDeposit: '250', options: ['subletting', 'other'] }),
    );
    expect(draft).toMatchObject({ petDepositEnabled: true, options: ['pets-allowed'] });
    expect(draft.termOverrides['custom-subletting'].body).toContain('written consent');
  });

  it('picks up on the matching step', () => {
    const at = (step: number, furthestStep = step, raw: object = {}) =>
      savedSteps(raw, { step, furthestStep });
    expect(Array.from({ length: 10 }, (_, step) => at(step).step)).toEqual([
      0, 1, 2, 3, 4, 4, 4, 4, 2, 5,
    ]);
    // The old landlord step came after the wording.
    expect(at(8)).toEqual({ step: STEP.people, furthestStep: STEP.agreement });
    expect(at(3, 4, { flow: 2 })).toEqual({ step: 3, furthestStep: 4 });
    expect(at(99, 99, { flow: 2 })).toEqual({ step: 5, furthestStep: 5 });
  });
});

describe('the lease follows its own columns', () => {
  const columns = {
    startDate: day('2027-03-01'),
    endDate: day('2028-02-29'),
    term: 'FIXED',
    monthlyRent: '1500.00',
    deposit: '1500.00',
    lateFee: '75.00',
    graceDays: 5,
    rentDueDay: 1,
    prorateFirstMonth: true,
    prorateLastMonth: true,
    moveInFee: '0.00',
    petDeposit: '0.00',
    occupants: null,
  } as unknown as Parameters<typeof withColumns>[1];

  it('changes nothing when they agree', () => {
    expect(withColumns(ready(), columns)).toEqual(ready());
  });

  it('rewrites amounts and dates wherever the wording quotes them', () => {
    const draft = withColumns(ready(), {
      ...columns,
      monthlyRent: '1650.50',
      lateFee: '0.00',
      endDate: day('2027-08-31'),
    } as never);
    expect(draft).toMatchObject({ endOption: 'custom', lateFeeEnabled: false });
    expect(wording(draft)).toContain('Rent is $1,650.50 per month.');
    expect(wording(draft)).toContain('ends on August 31, 2027.');
    expect(wording(draft)).not.toContain('late fee');
  });

  it('keeps a month-to-month lease month to month when billing is extended', () => {
    const draft = withColumns(ready({ endOption: 'month-to-month' }), {
      ...columns,
      term: 'MONTHLY',
      endDate: day('2027-12-31'),
    });
    expect(draft).toMatchObject({
      endOption: 'month-to-month',
      leaseType: 'month-to-month',
      endDate: '2027-12-31',
    });
    expect(wording(draft)).toContain('from month to month');
  });

  it('says whether it goes on after its end date', () => {
    const goesOn = withColumns(ready({ options: ['pets-allowed'] }), {
      ...columns,
      term: 'FIXED_THEN_MONTHLY',
    });
    expect(goesOn.options).toEqual(['auto-renew', 'pets-allowed']);
    expect(withColumns(goesOn, columns).options).toEqual(['pets-allowed']);
    const monthly = withColumns(goesOn, {
      ...columns,
      term: 'MONTHLY',
      endDate: day('2027-03-31'),
    });
    expect([monthly.leaseType, monthly.endDate]).toEqual(['month-to-month', '2027-03-31']);
    // And back, with an end date of its own.
    const fixed = withColumns(monthly, { ...columns, endDate: day('2027-08-31') });
    expect(fixed).toMatchObject({
      endOption: 'custom',
      leaseType: 'fixed',
      endDate: '2027-08-31',
      options: ['pets-allowed'],
    });
  });
});

describe('starting a lease', () => {
  it('keeps the template’s late fee within the state limit for this rent', () => {
    const fees = (state: string, rent: string) =>
      startingFees(
        { defaultFees: { lateFee: '75', graceDays: 5, moveInFee: '', petDeposit: '250' } },
        state,
        rent,
      );
    expect(fees('TX', '1500')).toMatchObject({
      lateFeeEnabled: true,
      lateFee: '75',
      petDeposit: '250',
    });
    // New York allows $50 or 5% of the rent, whichever is less.
    expect(fees('NY', '1500').lateFee).toBe('50.00');
    expect(fees('NY', '800').lateFee).toBe('40.00');
  });

  it('is due on the 1st unless its template says another day', () => {
    const defaultFees = { lateFee: '', graceDays: 5, moveInFee: '', petDeposit: '' };
    expect(startingFees({ defaultFees }, 'TX', '1500').rentDueDay).toBe(1);
    expect(
      startingFees({ defaultFees: { ...defaultFees, rentDueDay: 15 } }, 'TX', '1500').rentDueDay,
    ).toBe(15);
  });

  const source = {
    unitId: 'unit',
    endDate: day('2028-02-29'),
    term: 'FIXED' as const,
    monthlyRent: '1500',
    deposit: '1500',
    petDeposit: '250',
    lateFee: '75',
    graceDays: 5,
    tenants: [
      { tenantId: 'ben', isPrimary: false },
      { tenantId: 'ana', isPrimary: true },
    ],
    termsSnapshot: null,
  };

  it('renews with the same terms, and does not charge deposits again', () => {
    const before = ready({
      options: ['auto-renew'],
      lessorPhone: '555 0100',
      landlordUtilities: ['Water'],
      moveInFeeEnabled: true,
      moveInFee: '150',
      termOverrides: { rent: { title: 'Monthly rent' } },
    });
    const written = { ...source, draft: { data: { draft: before } } };
    const now = day('2027-12-01');
    const draft = renewalDefaults({ ...written, term: 'FIXED_THEN_MONTHLY' }, now);
    // What was agreed on later counts, not what it said when it was written.
    expect(renewalDefaults(written, now).options).toEqual(['pets-allowed']);
    expect(draft).toMatchObject({
      startDate: '2028-03-01',
      endDate: '2029-02-28',
      primaryTenantId: 'ana',
      lessorPhone: '555 0100',
      landlordUtilities: ['Water'],
      moveInFeeEnabled: false,
      petDepositEnabled: true,
      options: ['auto-renew', 'pets-allowed'],
      termOverrides: { rent: { title: 'Monthly rent' } },
    });
    expect(feesFromDraft(draft)).toMatchObject({
      depositCents: 0,
      petDepositCents: 0,
      moveInFeeCents: 0,
    });
  });

  it('keeps tenants out of the other occupants', () => {
    const tenants = 'Ana Lopez, Ben Cho, and Cy Reed';
    expect(onlyOccupants('Ana Lopez, Dee Cho and cy reed', tenants)).toBe('Dee Cho');
    expect(onlyOccupants('Dee Cho (age 4) & Eli Cho', tenants)).toBe('Dee Cho (age 4) & Eli Cho');
    const errors = (occupants: string) =>
      validatePeople(ready({ tenantNames: tenants, occupants })).occupants;
    expect(errors('Dee Cho')).toBeUndefined();
    expect(errors('ben cho, Dee Cho')).toBe('ben cho is already a tenant.');
    expect(errors('Ana Lopez and Ben Cho')).toBe('Ana Lopez and Ben Cho are already tenants.');
  });

  it('reads a lease that has only its stored terms', () => {
    const draft = renewalDefaults({
      ...source,
      petDeposit: '0',
      termsSnapshot: {
        template: smallLease(),
        overrides: { rent: { title: 'Monthly rent' } },
        items: [
          {
            id: 'rent',
            section: 'CLAUSE',
            title: 'Monthly rent',
            body: 'Rent is $1,500.00 per month.',
          },
        ],
        context: {
          petsAllowed: true,
          assignedParking: true,
          values: { landlord_name: 'Harbor Homes' },
        },
      },
    });
    expect(draft).toMatchObject({
      lessorName: 'Harbor Homes',
      assignedParking: true,
      options: ['auto-renew', 'pets-allowed'],
      template: { id: 'small-lease' },
      termOverrides: { rent: { title: 'Monthly rent' } },
      renewalTerms: [{ id: 'rent' }],
    });
  });
});
