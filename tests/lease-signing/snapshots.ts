import { emptyDraft } from '@/lib/lease-create/types';

const lines = (group: string) => [
  { label: `Older ${group}`, description: `The ${group} wording.` },
];

/** What was frozen when a lease was sent before everything it says was in one document. */
export const olderSnapshot = {
  property: { name: 'Synthetic House', street: '10 Test Street', city: 'Testville', state: 'CA' },
  unit: { number: '2' },
  lessor: { name: 'Synthetic Homes', signingName: 'Owner Account', email: 'owner@example.test' },
  parties: [
    { role: 'OWNER', expectedName: 'Owner Account' },
    { role: 'TENANT', expectedName: 'Tenant One' },
    { role: 'TENANT', expectedName: 'Tenant Two' },
  ],
  startDate: '2035-03-01T00:00:00.000Z',
  endDate: '2036-02-29T00:00:00.000Z',
  monthlyRent: '1690.00',
  deposit: '1000.00',
  lateFee: '75.00',
  graceDays: 5,
  rentDueDay: 1,
  moveInFee: '50.00',
  petDeposit: '200.00',
  prorateFirstMonth: true,
  occupants: 'Two residents',
  wizard: {
    leaseType: 'month-to-month',
    renewalNoticeDays: 60,
    returnedPaymentFee: '35.00',
    keyFee: '25.00',
    tenantUtilities: ['Electricity', 'Gas'],
    lessorAddress: '20 Mailing Street',
    lessorPhone: '415-555-0199',
    customClause: 'The agreed custom clause.',
    customRules: 'The agreed custom rule.',
  },
  termsSnapshot: {
    items: [
      { title: 'Parking', body: 'The resident may use parking space 12 for {{parking_fee}}.' },
      { title: 'Left out', body: 'This was not selected.', included: false },
    ],
    template: { items: [{ title: 'Unselected', body: 'Never part of the agreement.' }] },
  },
  selectedText: {
    options: lines('option'),
    clauses: lines('clause'),
    rules: lines('rule'),
    disclosures: lines('disclosure'),
  },
  addendums: [
    {
      documentId: 'pet-addendum',
      name: 'Pet addendum.pdf',
      mimeType: 'application/pdf',
      sha256: 'b'.repeat(64),
    },
    {
      documentId: 'parking-addendum',
      name: 'Parking addendum.txt',
      mimeType: 'text/plain',
      sha256: 'c'.repeat(64),
    },
  ],
};

/** What is frozen now: the lease as the builder wrote it. */
export const leaseSnapshot = {
  parties: [
    { role: 'OWNER', expectedName: 'Owner Account' },
    { role: 'TENANT', expectedName: 'Tenant One' },
  ],
  wizard: emptyDraft({
    unitId: 'unit-one',
    flow: 2,
    propertyAddress: '10 Test Street, Unit 2, Testville, TX 78701',
    propertyState: 'TX',
    startDate: '2035-03-01',
    tenantNames: 'Tenant One',
    lessorName: 'Synthetic Homes',
    monthlyRent: '1690',
    deposit: '1000',
    // Left over from an older draft; nothing in the lease says it.
    customClause: 'A clause nobody sees.',
  } as Parameters<typeof emptyDraft>[0]),
  termsSnapshot: {
    items: [
      { id: 'use', section: 'CLAUSE', title: 'Use', body: 'Only as a home.' },
      { id: 'quiet', section: 'RULE', title: 'Quiet hours', body: 'From 10 pm to 7 am.' },
      { id: 'lead', section: 'DISCLOSURE', title: 'Lead paint', body: 'None known.', bold: true },
    ],
  },
  addendums: [],
};
