import { describe, expect, it } from 'vitest';
import { agreementDocument, termsIn } from '@/lib/esign/agreement-document';
import { signingAs } from '@/lib/esign/signers';
import { leaseSnapshot, olderSnapshot } from '../lease-signing/snapshots';

const facts = (list: { label: string; value: string }[]) =>
  Object.fromEntries(list.map(({ label, value }) => [label, value]));

describe('a sent lease as a document', () => {
  it('prints a lease from the draft and wording it was sent with', () => {
    const lease = agreementDocument(leaseSnapshot);
    expect(lease.landlord).toBe('Synthetic Homes');
    expect(facts(lease.summary.facts)).toMatchObject({
      Landlord: 'Synthetic Homes',
      Tenant: 'Tenant One',
      Home: '10 Test Street, Unit 2, Testville, TX 78701',
    });
    expect(lease.summary.charges.find((row) => row.label === 'Rent')?.amount).toBe('$1,690.00');
    expect(lease.details).toEqual([]);
    expect(lease.terms.map((term) => term.title)).toEqual(['Use', 'Quiet hours', 'Lead paint']);
    expect(termsIn(lease.terms, 'DISCLOSURE')).toEqual([
      { id: 'lead', section: 'DISCLOSURE', title: 'Lead paint', body: 'None known.', bold: true },
    ]);
    expect(JSON.stringify(lease)).not.toContain('nobody sees');
  });

  it('prints everything an older lease recorded, and nothing that was left out', () => {
    const lease = agreementDocument(olderSnapshot);
    expect(facts(lease.summary.facts)).toEqual({
      Landlord: 'Synthetic Homes',
      Tenant: 'Tenant One and Tenant Two',
      Home: 'Synthetic House, 10 Test Street, Unit 2, Testville, CA',
      Term: 'March 1, 2035 to February 29, 2036',
      'Other occupants': 'Two residents',
    });
    expect(lease.summary.charges.map(({ label, amount }) => [label, amount])).toEqual([
      ['Rent', '$1,690.00'],
      ['Move-in fee', '$50.00'],
      ['Security deposit', '$1,000.00'],
      ['Pet deposit', '$200.00'],
      ['Late fee', '$75.00'],
      ['Returned payment', '$35.00'],
      ['Key replacement', '$25.00'],
    ]);
    expect(facts(lease.details)).toEqual({
      'Lease type': 'Month to month',
      'Renewal notice': '60 days',
      'First month prorated': 'Yes',
      'Tenant pays': 'Electricity, Gas',
      'Landlord address': '20 Mailing Street',
      'Landlord phone': '415-555-0199',
    });
    expect(lease.terms.map((term) => [term.section, term.body])).toEqual([
      // A blank nobody filled in is named rather than hidden.
      ['CLAUSE', 'The resident may use parking space 12 for [Parking fee].'],
      ['CLAUSE', 'The option wording.'],
      ['CLAUSE', 'The clause wording.'],
      ['CLAUSE', 'The agreed custom clause.'],
      ['RULE', 'The rule wording.'],
      ['RULE', 'The agreed custom rule.'],
      ['DISCLOSURE', 'The disclosure wording.'],
    ]);
    expect(lease.addendums.map((file) => file.name)).toEqual([
      'Pet addendum.pdf',
      'Parking addendum.txt',
    ]);
  });

  it('names what an older lease charges with its rent', () => {
    const rentExtras = [
      { id: 'parking', name: 'Parking', amount: '50.00', from: null, until: null },
      { id: 'special', name: 'Move-in special', amount: '-200.00', from: null, until: '2035-03' },
    ];
    const first = (snapshot: object) =>
      agreementDocument({ ...olderSnapshot, rentExtras, ...snapshot })
        .summary.charges.slice(0, 4)
        .map(({ label, when, amount }) => [label, when, amount]);
    expect(first({})).toEqual([
      ['Rent', '1st of each month', '$1,690.00'],
      ['Parking', '1st of each month', '$50.00'],
      ['Move-in special', 'March 1, 2035 to March 31, 2035', '-$200.00'],
      ['Move-in fee', 'March 1, 2035', '$50.00'],
    ]);
    // Without its dates nobody knows which days those are.
    expect(first({ endDate: '' })[2]).toEqual(['Move-in special', '1st of each month', '-$200.00']);
  });

  it('reads a damaged copy without failing', () => {
    for (const snapshot of [null, 'text', [], { termsSnapshot: { items: 'none' } }])
      expect(agreementDocument(snapshot).terms).toEqual([]);
  });
});

it('says who a landlord’s signature is for only when somebody else signs', () => {
  expect(signingAs('TENANT', 'Sam Castillo', 'Harbor Homes')).toBe('Tenant');
  expect(signingAs('OWNER', 'Olive Owner', 'Harbor Homes LLC')).toBe(
    'Landlord, for Harbor Homes LLC',
  );
  expect(signingAs('OWNER', 'Olive Owner', ' olive owner ')).toBe('Landlord');
  expect(signingAs('OWNER', 'Olive Owner', '')).toBe('Landlord');
});
