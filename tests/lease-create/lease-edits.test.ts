import { describe, expect, it } from 'vitest';
import { agreementOf } from '@/lib/lease-create/agreement';
import { settle } from '@/lib/lease-create/draft-model';
import { genericContent } from '@/lib/lease-create/generic-lease';
import {
  addTerm,
  chooseTemplate,
  freshTermId,
  removeTerm,
  resetTerm,
  restoreTerm,
  revertTerms,
  setConflictAside,
  setTermValue,
  termSuggestions,
  updateTerm,
  withChargeClause,
  withFieldInTerm,
} from '@/lib/lease-create/lease-edits';
import { leaseLimits, withinLimit } from '@/lib/lease-create/fees';
import { leaseSummary, moveInCharges } from '@/lib/lease-create/lease-summary';
import { stateLease } from '@/lib/lease-create/state-leases';
import type { TemplateContent, TemplateDefinition } from '@/lib/lease-create/templates';
import { emptyDraft, type WizardDraft } from '@/lib/lease-create/types';
import { amountOf, typedValue, withAmount, withPets } from '@/lib/lease-create/value-sources';
import { smallLease } from './small-lease';

const template = (content: TemplateContent, id = 'lease', version = 1): TemplateDefinition => ({
  ...content,
  id,
  version,
  // Stored clauses carry their template's id.
  items: content.items.map((item) => ({ ...item, id: `${id}.${item.id}` })),
});
const ready = (overrides: Partial<WizardDraft> = {}): WizardDraft =>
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
const shown = (draft: WizardDraft) =>
  agreementOf(draft)!
    .terms.filter((term) => term.included)
    .map((term) => term.id);
const offered = (draft: WizardDraft, section: 'CLAUSE' | 'RULE' | 'DISCLOSURE') =>
  termSuggestions(draft, agreementOf(draft)!, section);

describe('changing a clause on one lease', () => {
  it('keeps only what differs from the template', () => {
    const draft = ready();
    const edited = updateTerm(draft, 'rent', { body: 'Rent is {{monthly_rent}}, by check.' });
    expect(edited.termOverrides).toEqual({ rent: { body: 'Rent is {{monthly_rent}}, by check.' } });
    expect(edited.template).toBe(draft.template);
    const back = updateTerm(edited, 'rent', { body: 'Rent is {{monthly_rent}} per month.' });
    expect(back.termOverrides).toEqual({});
    expect(updateTerm(draft, 'rent', { title: 'Rent' })).toBe(draft);
    expect(updateTerm(updateTerm(draft, 'rent', { bold: true }), 'rent', { bold: false })).toEqual(
      draft,
    );
  });

  it('resets the wording without putting a removed clause back', () => {
    const draft = removeTerm(updateTerm(ready(), 'home', { title: 'The home' }), 'home');
    expect(shown(draft)).not.toContain('home');
    const reset = resetTerm(draft, 'home');
    expect(reset.termOverrides).toEqual({ home: { included: false } });
    expect(restoreTerm(reset, 'home').termOverrides).toEqual({});
    expect(shown(restoreTerm(draft, 'home'))).toContain('home');
  });

  it('adds a clause to this lease and takes it away without a trace', () => {
    const draft = ready();
    const added = addTerm(draft, { id: 'garden', section: 'RULE', title: 'Garden', body: 'Water it.' });
    expect(shown(added).at(-1)).toBe('garden');
    expect(freshTermId(added, 'garden')).toBe('garden-2');
    expect(freshTermId(added, 'rent')).toBe('rent-2');
    expect(removeTerm(added, 'garden')).toEqual(draft);
    expect(removeTerm(draft, 'nothing')).toBe(draft);
    // Its own words are all there is to go back to.
    expect(resetTerm(added, 'garden')).toBe(added);
  });

  it('offers what was taken out, then clauses that apply to this lease', () => {
    const draft = removeTerm(ready({ template: template(genericContent('General')) }), 'lease.guests');
    const clauses = offered(draft, 'CLAUSE');
    expect(clauses[0]).toMatchObject({ id: 'lease.guests', group: 'Removed', removed: true });
    // Pets are not allowed on this lease, so its pet clauses are not something to add.
    expect(clauses.map((clause) => clause.title)).not.toContain('Pets');
    expect(clauses.map((clause) => clause.title)).not.toContain('Pet deposit');
    expect(offered(draft, 'DISCLOSURE').some((clause) => clause.group === 'Texas')).toBe(true);
    expect(offered(restoreTerm(draft, 'lease.guests'), 'CLAUSE')[0].removed).toBeUndefined();
  });

  it('undoes one removal and leaves every later edit alone', () => {
    const before = updateTerm(ready(), 'rent', { body: 'Rent is due monthly.' });
    const after = removeTerm(before, 'deposit');
    const later = updateTerm(after, 'home', { title: 'The home' });
    const back = revertTerms(later, before, after);
    expect(shown(back)).toEqual(shown(before));
    expect(back.termOverrides).toEqual({
      rent: { body: 'Rent is due monthly.' },
      home: { title: 'The home' },
    });
  });

  it('swaps the California rent limit for the exemption, and back', () => {
    const draft = ready({ propertyState: 'CA', template: template(stateLease('CA')) });
    const limits = shown(draft).find((id) => id.endsWith('ca-rent-limits'))!;
    expect(limits).toBeTruthy();
    const exempt = offered(draft, 'DISCLOSURE').find((clause) => clause.replaces)!;
    const swapped = addTerm(draft, { ...exempt, id: freshTermId(draft, exempt.id) });
    expect(shown(swapped)).toContain(exempt.id);
    expect(shown(swapped)).not.toContain(limits);
    expect(agreementOf(swapped)!.conflicts).toEqual([]);
    expect(removeTerm(swapped, exempt.id)).toEqual(draft);
  });
});

describe('settling a conflict on one lease', () => {
  it('puts the lease’s own amount in place of a typed one', () => {
    const draft = updateTerm(ready(), 'rent', { body: 'Rent is $1,400 per month.' });
    const agreement = agreementOf(draft)!;
    expect(agreement.conflicts).toHaveLength(1);
    const [conflict] = agreement.conflicts;
    const fixed = withFieldInTerm(draft, agreement, 'rent', conflict.subject)!;
    expect(agreementOf(fixed)!.conflicts).toEqual([]);
    expect(fixed.termOverrides).toEqual({});
    expect(agreementOf(setConflictAside(draft, conflict))!.conflicts).toEqual([]);
    expect(setConflictAside(setConflictAside(draft, conflict), conflict).ignored).toHaveLength(1);
  });

  it('adds the clause for a charge nothing in the wording states', () => {
    const draft = ready({ returnedPaymentFee: '35' });
    const agreement = agreementOf(draft)!;
    expect(agreement.conflicts.map((conflict) => conflict.missing)).toEqual([true]);
    const added = withChargeClause(draft, agreement, 'returned_payment_fee')!;
    expect(agreementOf(added.draft)!.conflicts).toEqual([]);
    expect(shown(added.draft)).toContain(added.id);

    const removed = removeTerm(ready(), 'late-fee');
    const back = withChargeClause(removed, agreementOf(removed)!, 'late_fee')!;
    expect(back).toEqual({ draft: ready(), id: 'late-fee' });
  });
});

describe('values changed inside the wording', () => {
  it('go to the field the lease keeps them in', () => {
    expect(setTermValue(ready(), 'monthly_rent', '1650').monthlyRent).toBe('1650');
    expect(setTermValue(ready(), 'late_fee', '')).toMatchObject({ lateFee: '', lateFeeEnabled: false });
    expect(setTermValue(ready(), 'quiet_hours', '9 to 7').placeholderValues).toEqual({
      quiet_hours: '9 to 7',
    });
    const draft = ready();
    expect(setTermValue(draft, 'end_date', '2029-01-01')).toBe(draft);
  });

  it('treats a blank or zero fee as not charged, and shows it blank', () => {
    expect(withAmount('moveInFee', '150')).toEqual({ moveInFee: '150', moveInFeeEnabled: true });
    expect(withAmount('moveInFee', '0')).toEqual({ moveInFee: '0', moveInFeeEnabled: false });
    // Something that is not an amount stays on, so the mistake is pointed out.
    expect(withAmount('lateFee', 'abc').lateFeeEnabled).toBe(true);
    expect(withAmount('keyFee', '50')).toEqual({ keyFee: '50' });
    expect(amountOf(ready({ petDeposit: '250' }), 'petDeposit')).toBe('');
    expect(amountOf(ready({ lateFeeEnabled: false, lateFee: '0' }), 'lateFee')).toBe('0');
    expect(typedValue(ready(), 'monthly_rent')).toBe('1500');
    expect(typedValue(ready({ placeholderValues: { quiet_hours: 'ten' } }), 'quiet_hours')).toBe('ten');
  });
});

describe('amounts past a limit the state sets', () => {
  const parts = (draft: WizardDraft) => leaseLimits(draft).map(({ part, fix }) => [part, fix]);

  it('are found from the lease’s own rent, and one click keeps to them', () => {
    const texas = ready({ deposit: '9000', lateFee: '75' });
    expect(parts(texas)).toEqual([]);
    const california = settle({ ...texas, propertyState: 'CA' });
    expect(parts(california)).toEqual([['deposit', '1500.00']]);
    const [problem] = leaseLimits(california);
    expect(leaseLimits(settle({ ...california, ...withinLimit(problem) }))).toEqual([]);
  });

  it('leave out charges that are switched off', () => {
    // North Carolina limits a late fee to $15 or 5% of the rent, and asks for 5 days of grace.
    const lease = ready({ propertyState: 'NC', deposit: '1000', lateFee: '100', graceDays: 2 });
    expect(parts(lease)).toEqual([
      ['lateFee', '75.00'],
      ['graceDays', '5'],
    ]);
    expect(parts(settle({ ...lease, lateFeeEnabled: false }))).toEqual([]);
    const [, days] = leaseLimits(lease);
    expect(withinLimit(days)).toEqual({ graceDays: 5 });
  });
});

describe('writing the lease with another template', () => {
  const general = template(genericContent('General'), 'general');
  const texas = template(stateLease('TX'), 'texas');

  it('takes its fees and drops edits to clauses that are gone', () => {
    const draft = chooseTemplate(ready({ template: null }), general);
    expect(draft).toMatchObject({ lateFee: '75', returnedPaymentFee: '25', graceDays: 5 });
    const edited = addTerm(updateTerm(draft, 'general.guests', { body: 'None.' }), {
      id: 'garden',
      section: 'RULE',
      title: 'Garden',
      body: 'Water it.',
    });
    const moved = chooseTemplate(edited, texas);
    expect(moved.template).toBe(texas);
    expect(Object.keys(moved.termOverrides)).toEqual(['garden']);
    expect(agreementOf(moved)!.conflicts).toEqual([]);
  });

  it('keeps fees somebody changed, and edits when only the version is newer', () => {
    const draft = {
      ...chooseTemplate(ready({ template: null }), general),
      ...withAmount('lateFee', '40'),
    };
    expect(chooseTemplate(draft, texas).lateFee).toBe('40');
    const other = template({ ...genericContent('G'), defaultFees: { ...general.defaultFees, lateFee: '20', keyFee: '45' } }, 'other');
    expect(chooseTemplate(draft, other)).toMatchObject({ lateFee: '40', keyFee: '45' });
    const edited = updateTerm(draft, 'general.guests', { body: 'None.' });
    expect(chooseTemplate(edited, { ...general, version: 2 }).termOverrides).toEqual(
      edited.termOverrides,
    );
  });
});

describe('a template with its own due day, or where pets are allowed', () => {
  const plain = template(genericContent('Plain'), 'plain');
  const own = template(
    {
      ...genericContent('Own'),
      defaultFees: { ...plain.defaultFees, rentDueDay: 5, petsAllowed: true, petDeposit: '300' },
    },
    'own',
  );
  const pets = (draft: WizardDraft) => [draft.options.includes('pets-allowed'), draft.petDepositEnabled];

  it('sets both on the lease, and takes both back', () => {
    const chosen = chooseTemplate(ready({ template: null }), own);
    expect(chosen).toMatchObject({ rentDueDay: 5, petDeposit: '300' });
    expect(pets(chosen)).toEqual([true, true]);
    expect(agreementOf(chosen)!.conflicts).toEqual([]);
    const back = chooseTemplate(chosen, plain);
    expect(back.rentDueDay).toBe(1);
    expect(pets(back)).toEqual([false, false]);
  });

  it('leaves what this lease was given by hand', () => {
    const chosen = chooseTemplate(ready({ template: null }), plain);
    const byHand = settle({ ...chosen, rentDueDay: 10, ...withPets(chosen, true) });
    const moved = chooseTemplate(byHand, template(genericContent('Third'), 'third'));
    expect(moved.rentDueDay).toBe(10);
    expect(pets(moved)[0]).toBe(true);
    const forbidden = settle({ ...chooseTemplate(chosen, own), options: ['auto-renew'] });
    expect(pets(chooseTemplate(forbidden, own))[0]).toBe(false);
  });

  it('charges the deposit that goes with pets, if there is one', () => {
    const none = { options: ['auto-renew' as const], petDeposit: '' };
    expect(withPets(none, true)).toEqual({
      options: ['auto-renew', 'pets-allowed'],
      petDeposit: '',
      petDepositEnabled: false,
    });
    expect(withPets({ ...none, petDeposit: '250' }, true)).toMatchObject({ petDepositEnabled: true });
    expect(withPets({ options: ['pets-allowed'], petDeposit: '250' }, false)).toEqual({ options: [] });
  });
});

describe('what a lease opens with', () => {
  const table = (draft: WizardDraft) =>
    leaseSummary(draft).charges.map(({ label, when, amount }) => `${label} | ${when} | ${amount}`);

  it('lists every charge once, and what is due at move-in', () => {
    const draft = ready({
      moveInFeeEnabled: true,
      moveInFee: '150',
      returnedPaymentFee: '35',
      keyFee: '50',
    });
    expect(table(draft)).toEqual([
      'Rent | 1st of each month | $1,500.00',
      'March rent | March 1, 2027 | $1,500.00',
      'Move-in fee | March 1, 2027 | $150.00',
      'Security deposit | March 1, 2027 | $1,500.00',
      'Due at move-in | March 1, 2027 | $3,150.00',
      'Late fee | After 5 days | $75.00',
      'Returned payment | Each | $35.00',
      'Key replacement | Each | $50.00',
    ]);
    expect(leaseSummary(draft).facts.map(({ value }) => value)).toEqual([
      'Harbor Homes LLC',
      'Ana Ruiz',
      '25 Oak Avenue, Unit 3A, Austin, TX 78701',
      'March 1, 2027 to February 29, 2028',
      '',
    ]);
  });

  it('starts mid-month with the days that are left, or with no rent yet', () => {
    const draft = ready({ startDate: '2027-03-15' });
    expect(table(draft)).toContain('Prorated rent · March | March 15, 2027 | $822.58');
    expect(table(draft)).toContain('Due at move-in | March 15, 2027 | $2,322.58');
    expect(table({ ...draft, prorateFirstMonth: false })).toContain(
      'Due at move-in | March 15, 2027 | $1,500.00',
    );
  });

  it('charges a renewal only what the landlord does not hold yet', () => {
    const draft = ready({
      deposit: '1600',
      heldDeposit: '1500.00',
      options: ['pets-allowed'],
      petDepositEnabled: true,
      petDeposit: '250',
      heldPetDeposit: '250.00',
    });
    expect(table(draft)).toEqual([
      'Rent | 1st of each month | $1,500.00',
      'March rent | March 1, 2027 | $1,500.00',
      'Security deposit | $1,500.00 already held | $1,600.00',
      'Pet deposit | Already held | $250.00',
      'Due at start | March 1, 2027 | $1,600.00',
      'Late fee | After 5 days | $75.00',
    ]);
  });

  it('has no end date month to month, and nothing it does not know', () => {
    expect(leaseSummary(ready({ endOption: 'month-to-month' })).facts[3].value).toBe(
      'Month to month from March 1, 2027',
    );
    const blank = leaseSummary(emptyDraft({ lateFeeEnabled: false }));
    expect(blank.charges).toEqual([]);
    expect(blank.facts.every(({ value }) => value === '')).toBe(true);
    expect(moveInCharges(emptyDraft())).toBeNull();
  });

  it('leaves out rent from before the month it is asked in, as the ledger does', () => {
    const draft = ready();
    expect(moveInCharges(draft)!.totalCents).toBe(300_000);
    const later = moveInCharges(draft, new Date('2027-05-10T00:00:00Z'))!;
    expect(later.totalCents).toBe(150_000);
    expect(later.recurring[0].date.toISOString().slice(0, 10)).toBe('2027-05-01');
  });
});
