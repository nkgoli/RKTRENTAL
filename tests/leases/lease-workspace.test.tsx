import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { EditTerms } from '@/app/(manager)/leases/Terms';
import type { Area, Member } from '@/lib/auth/areas';
import type { ConditionLine } from '@/lib/condition/core';
import { isoDay, type DepositLine } from '@/lib/deposits/core';
import type { LeaseEnding } from '@/lib/leases/ended';
import type { LeaseSettings } from '@/lib/leases/load-settings';
import type { PeopleView } from '@/lib/leases/people-fields';
import type { Note } from '@/lib/notes/core';
import type { LeaseRules } from '@/lib/rules/core';
import { wordsOf } from '../support/line';

const fixture = vi.hoisted(() => ({
  lease: {} as Record<string, unknown>,
  agreement: null as Record<string, unknown> | null,
  /** The lease still says what was sent. */
  current: true,
  /** What the builder saved with the lease. */
  written: null as Record<string, unknown> | null,
  /** The builder's draft while the lease is one. */
  open: null as Record<string, unknown> | null,
  reopenable: false,
  /** Who goes with it when it is removed; null while it can't be. */
  leaving: null as { id: string }[] | null,
  /** What can be put right about how it ended. */
  ending: null as LeaseEnding | null,
  /** Who is on it, and since when, while it runs. */
  people: null as PeopleView | null,
  /** What is otherwise for it than for all the others. */
  settings: null as LeaseSettings | null,
  /** The lease that takes over the home. */
  next: null as { id: string; startDate: Date } | null,
  mode: 'off' as 'off' | 'sandbox' | 'live',
  /** Who can be made the property's owner. */
  owners: [] as { id: string; name: string; email: string }[],
  /** The emails about it, newest first. */
  mails: [] as Record<string, unknown>[],
  /** The condition reports of those who live there. */
  condition: [] as ConditionLine[],
  /** What is held of theirs, or what became of it. */
  deposit: null as (DepositLine & { recorded: boolean }) | null,
  asked: [] as unknown[],
  /** The house rules that go with it. */
  rules: null as LeaseRules | null,
  /** Who looks at the lease. */
  who: { role: 'MANAGER' } as Member,
  /** The rent that has come due is posted. */
  post: vi.fn(),
  /** What the team wrote down about it. */
  notes: [] as Note[],
  /** What the form for its terms was given. */
  form: null as ComponentProps<typeof EditTerms> | null,
  /** The files on its Documents tab. */
  files: [] as { uploaded: string }[],
}));
const rowProps = vi.hoisted(() => [] as Record<string, unknown>[]);
// Records what the server page hands the client ledger rows (it must stay serializable).
vi.mock('@/components/payments/RentLedger', async (original) => {
  const real = await original<typeof import('@/components/payments/RentLedger')>();
  return {
    ...real,
    RentLedgerRows: (props: Parameters<typeof real.RentLedgerRows>[0]) => {
      rowProps.push(props);
      return real.RentLedgerRows(props);
    },
  };
});
vi.mock('@/lib/auth/access', () => ({
  requireArea: async () => ({
    organizationId: 'org-1',
    subjectId: 'user-owner',
    ...fixture.who,
  }),
}));
vi.mock('@/lib/db/client', () => ({
  db: {
    leaseAgreement: { findFirst: async () => fixture.agreement },
    leaseDraft: { findUnique: async () => fixture.written && { data: fixture.written } },
    leaseTemplate: { findFirst: async () => ({ id: 'template-1', name: 'Texas lease' }) },
    unit: { count: async () => 1 },
    emailDelivery: { findMany: async () => fixture.mails },
    user: { findMany: async () => fixture.owners },
  },
}));
vi.mock('@/lib/mail/channel', () => ({ sessionChannel: async () => ({ mode: fixture.mode }) }));
vi.mock('@/lib/condition/load', () => ({
  conditionOf: async (...asked: unknown[]) => {
    fixture.asked.push(asked);
    return fixture.condition;
  },
}));
vi.mock('@/lib/deposits/load', () => ({
  depositOf: async (...asked: unknown[]) => {
    fixture.asked.push(asked);
    return fixture.deposit;
  },
}));
vi.mock('@/lib/rules/load', () => ({
  loadLeaseRules: async (...asked: unknown[]) => {
    fixture.asked.push(asked);
    return fixture.rules;
  },
}));
vi.mock('@/app/(manager)/leases/rules/actions', () => ({ loadLeaseRulesAction: vi.fn() }));
vi.mock('@/lib/notes/store', () => ({
  notesAbout: async (...asked: unknown[]) => {
    fixture.asked.push(['notes', ...asked]);
    return fixture.notes;
  },
}));
vi.mock('@/components/notes/actions', () => ({}));
vi.mock('@/lib/esign/service', () => ({
  SIGNED_LEASE_NAME: 'Signed lease agreement.pdf',
  sentCopyMatches: async () => fixture.current,
}));
vi.mock('@/lib/lease-create/drafts', () => ({ loadLeaseDraft: async () => fixture.open }));
vi.mock('@/lib/leases/reopen', () => ({ canReopen: async () => fixture.reopenable }));
vi.mock('@/lib/leases/ended', () => ({
  loadEnding: async (...asked: unknown[]) => {
    fixture.asked.push(['ending', ...asked]);
    return fixture.ending;
  },
}));
vi.mock('@/app/(manager)/leases/ending-actions', () => ({}));
vi.mock('@/lib/leases/people', () => ({
  loadPeople: async (...asked: unknown[]) => {
    fixture.asked.push(['people', ...asked]);
    return fixture.people;
  },
}));
vi.mock('@/app/(manager)/leases/people-actions', () => ({}));
vi.mock('@/lib/leases/load-settings', () => ({
  loadLeaseSettings: async (...asked: unknown[]) => {
    fixture.asked.push(['settings', ...asked]);
    return fixture.settings;
  },
}));
vi.mock('@/app/(manager)/leases/home-actions', () => ({}));
vi.mock('@/lib/leases/bring-in', () => ({
  isRemovable: async () => fixture.leaving !== null,
  leavingWith: async () => fixture.leaving,
}));
vi.mock('@/app/(manager)/leases/actions', () => ({
  chargeFromAction: vi.fn(),
  editLeaseAction: vi.fn(),
  deleteDraftLeaseAction: vi.fn(),
  removeLeaseAction: vi.fn(),
}));
vi.mock('@/app/(manager)/leases/new/actions', () => ({ prepareSigningAction: vi.fn() }));
vi.mock('@/app/(manager)/owners/actions', () => ({ chooseOwnerAction: vi.fn() }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('@/lib/leases/queries', () => ({
  leasesDb: () => ({ detail: async () => fixture.lease, next: async () => fixture.next }),
}));
vi.mock('@/lib/ledger', async (original) => ({
  ...(await original<typeof import('@/lib/ledger')>()),
  ensureRentCharges: fixture.post,
}));
vi.mock('@/components/shell/PageHeader', () => ({
  PageHeader: ({
    meta,
    back,
    actions,
  }: {
    meta?: string;
    back?: { href: string; label: string };
    actions?: { label: string; href: string }[];
  }) => (
    <header data-testid="page-header">
      {back && <a href={back.href}>{back.label}</a>}
      <p>{meta}</p>
      {actions?.map((action) => (
        <a key={action.label} href={action.href}>
          {action.label}
        </a>
      ))}
    </header>
  ),
}));
vi.mock('@/app/(manager)/leases/LeaseForms', () => ({
  FormDisclosure: ({ label, children }: { label: string; children: React.ReactNode }) => (
    <details>
      <summary>{label}</summary>
      {children}
    </details>
  ),
  NoticeForm: () => <form aria-label="Record lease notice" />,
  LeaseStatusActions: ({ does }: { does: string }) => <button>{`${does} lease`}</button>,
}));
vi.mock('@/app/(manager)/leases/Terms', () => ({
  EditTerms: (props: ComponentProps<typeof EditTerms>) => {
    fixture.form = props;
    return <button>Edit terms</button>;
  },
  RemoveRentChange: ({ says }: { says: string }) => <button aria-label={`Remove: ${says}`} />,
}));
vi.mock('@/app/(manager)/leases/[id]/LeaseDocumentGrid', () => ({
  LeaseDocumentGrid: ({ documents }: { documents: typeof fixture.files }) => {
    fixture.files = documents;
    return <div>Upload lease document · Document controls</div>;
  },
}));

import LeaseDetailPage from '@/app/(manager)/leases/[id]/page';
import { leaseDraft, tenant as signer, withTenant } from '../lease-editor/fixture';

const day = (date: string) => new Date(`${date}T00:00:00Z`);
async function render(query: { tab?: string; propertyId?: string; unitId?: string } = {}) {
  return renderToStaticMarkup(
    await LeaseDetailPage({
      params: Promise.resolve({ id: 'lease-1' }),
      searchParams: Promise.resolve(query),
    }),
  );
}

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ');
/** What a page says before anything on it is opened. */
const shown = (html: string) => text(html.replace(/<dialog[\s\S]*?<\/dialog>/g, ' '));
/** The document on the Agreement tab, and everything beside it. */
const agreementTab = async () => {
  const html = await render({ tab: 'agreement' });
  const at = html.indexOf('aria-label="Lease agreement"');
  const [before, document] = [html.slice(0, at), html.slice(at)];
  return { html, beside: text(before), first: shown(before), paper: text(document) };
};
const frozen = (over: Record<string, unknown> = {}) => ({
  id: 'agreement-1',
  leaseId: 'lease-1',
  version: 2,
  signedAt: null,
  supersededAt: null,
  archiveStatus: 'AWAITING_SIGNATURES',
  snapshot: {
    wizard: leaseDraft({ ...withTenant, lessorName: 'Harbor Homes LLC' }),
    termsSnapshot: {
      items: [{ id: 'use', section: 'CLAUSE', title: 'Use', body: 'Only as a home.' }],
    },
  },
  parties: [
    {
      id: 'p1',
      userId: 'user-tenant',
      role: 'TENANT',
      expectedName: signer.name,
      fullName: signer.name,
      signedAt: day('2026-10-01'),
    },
    {
      id: 'p2',
      userId: 'user-owner',
      role: 'OWNER',
      expectedName: 'Morgan Owner',
      fullName: null,
      signedAt: null,
    },
  ],
  files: [],
  ...over,
});
const signedPdf = {
  id: 'doc-signed',
  name: 'Signed lease agreement.pdf',
  kind: 'LEASE',
  mimeType: 'application/pdf',
  sizeBytes: 24_576n,
  createdAt: day('2025-11-24'),
  _count: { agreementFiles: 1 },
};

beforeEach(() => {
  Object.assign(fixture, {
    agreement: null,
    current: true,
    written: null,
    open: null,
    reopenable: false,
    mode: 'off',
    mails: [],
    condition: [],
    deposit: null,
    asked: [],
    rules: null,
    who: { role: 'MANAGER' },
    leaving: null,
    ending: null,
    people: null,
    settings: null,
    notes: [],
    form: null,
  });
  fixture.post.mockReset();
  fixture.lease = {
    id: 'lease-1',
    organizationId: 'org-1',
    status: 'ACTIVE',
    eSignStatus: 'SIGNED',
    unitId: 'unit-1',
    unit: {
      number: '4B',
      isImplicit: false,
      property: {
        id: 'property-1',
        ownerId: 'user-owner' as string | null,
        name: 'Maple Court',
        street: '214 Maple Ave',
        city: 'Austin',
        state: 'TX',
        postalCode: '78704',
      },
      leases: [],
    },
    startDate: day('2025-12-01'),
    endDate: day('2026-11-30'),
    term: 'FIXED',
    monthlyFrom: null,
    createdAt: day('2025-11-10'),
    signedAt: day('2025-11-18'),
    monthlyRent: '1850',
    rentDueDay: 1,
    rentSteps: null,
    prorateFirstMonth: true,
    prorateLastMonth: true,
    deposit: '1850',
    petDeposit: '0',
    moveInFee: '0',
    lateFee: '75',
    graceDays: 5,
    occupants: null,
    templateId: 'template-1',
    tenants: [
      {
        tenantId: 'tenant-1',
        isPrimary: true,
        joinedOn: null,
        tenant: { id: 'tenant-1', name: 'Alex Rivera', email: 'alex@example.com' },
      },
    ],
    formerTenants: [],
    documents: [],
    charges: [],
    payments: [],
    events: [],
  };
});

afterEach(() => void vi.useRealTimers());

describe('agreement tab', () => {
  it('shows the lease as it was sent, who has signed and how to reach the rest', async () => {
    fixture.agreement = frozen();
    fixture.lease.eSignStatus = 'PARTIALLY_SIGNED';
    const { html, beside, paper } = await agreementTab();
    expect(paper).toContain('Residential lease');
    expect(paper).toContain('Landlord Harbor Homes LLC');
    expect(paper).toContain('Only as a home.');
    expect(paper).toContain('Morgan Owner Landlord, for Harbor Homes LLC');
    expect(beside).toContain(`${signer.name} Tenant`);
    expect(beside).toContain('Waiting');
    expect(beside).toContain('Copy signing link');
    // The manager looking at this is also the one who signs for the landlord.
    expect(html).toContain('href="/sign/leases/lease-1"');
    expect(beside).toContain('Review and sign');
    expect(beside).not.toMatch(/Send (again|for signature)/);
    fixture.agreement = frozen({
      parties: frozen().parties.map((party) => ({ ...party, userId: `other-${party.id}` })),
    });
    expect((await agreementTab()).beside).not.toContain('Review and sign');
  });

  it('shows the last email to each signer and offers another to whoever has not signed', async () => {
    const [ana, owner] = frozen().parties;
    const waiting = { ...ana, signedAt: null, fullName: null };
    fixture.agreement = frozen({ parties: [waiting, owner] });
    fixture.lease.eSignStatus = 'SENT';
    // Not set up: the link is there to share, and nothing pretends to email anyone.
    expect((await agreementTab()).beside).not.toMatch(/Email signers|Send reminder/);

    fixture.mode = 'live';
    let { beside } = await agreementTab();
    expect(beside).toContain('Email signers');
    expect(beside).toContain('Copy signing link');

    const mail = (status: string, sentAt: string, party = 'p1') => ({
      id: `mail-${status}`,
      eventKey: `lease-sign:lease-1:agreement-1:${party}`,
      recipient: 'alex@example.com',
      status,
      sentAt: day(sentAt),
    });
    fixture.mails = [mail('FAILED', '2026-10-03'), mail('ACCEPTED', '2026-10-02')];
    ({ beside } = await agreementTab());
    expect(beside).toContain(`${signer.name} Tenant Email failed`);
    // The last one never left, so this is no reminder.
    expect(beside).toContain('Email signers');

    fixture.mails = [mail('ACCEPTED', '2026-10-03')];
    ({ beside } = await agreementTab());
    expect(beside).toMatch(new RegExp(`${signer.name} Tenant Emailed Oct [23], 2026`));
    expect(beside).toContain('Send reminder');

    fixture.mode = 'sandbox';
    fixture.mails = [mail('RECORDED', '2026-10-03')];
    const { html } = await agreementTab();
    expect(html).toContain('href="/sandbox/mail/mail-RECORDED"');

    // The only one left to sign is looking at this page: no email to themselves.
    fixture.agreement = frozen();
    ({ beside } = await agreementTab());
    expect(beside).toContain('Review and sign');
    expect(beside).not.toMatch(/Email signers|Send reminder/);
  });

  it('asks nobody to sign a lease that is over', async () => {
    fixture.agreement = frozen();
    fixture.lease.eSignStatus = 'PARTIALLY_SIGNED';
    fixture.lease.status = 'TERMINATED';
    fixture.mode = 'live';
    const { html, beside } = await agreementTab();
    expect(beside).toContain('Not signed');
    expect(beside).toContain(`${signer.name} Tenant`);
    expect(html).not.toContain('Awaiting signatures');
    expect(beside).not.toMatch(/Review and sign|Copy signing link|Email signers|Send/);
  });

  it('offers a signed lease as a file, or to make that file again', async () => {
    const signed = {
      signedAt: day('2026-10-02'),
      parties: frozen().parties.map((party) => ({
        ...party,
        fullName: party.expectedName,
        signedAt: day('2026-10-02'),
      })),
    };
    fixture.lease.documents = [signedPdf];
    fixture.agreement = frozen({
      ...signed,
      archiveStatus: 'ARCHIVED',
      files: [{ slot: 'LEASE', documentId: 'doc-signed' }],
    });
    let { beside } = await agreementTab();
    expect(beside).toContain('Signed lease agreement.pdf Preview Download');
    expect(beside).not.toContain('Copy signing link');
    fixture.agreement = frozen({ ...signed, archiveStatus: 'PDF_FAILED' });
    ({ beside } = await agreementTab());
    expect(beside).toContain('All signatures are saved.');
    expect(beside).toContain('Try again');
  });

  it('says when the lease changed after it was sent, and sends it again', async () => {
    fixture.agreement = frozen();
    fixture.current = false;
    fixture.lease.eSignStatus = 'SENT';
    fixture.written = { draft: leaseDraft(withTenant) };
    fixture.lease.termsSnapshot = {
      items: [{ id: 'use', section: 'CLAUSE', title: 'Use', body: 'As a home and an office.' }],
    };
    const { beside, paper } = await agreementTab();
    expect(beside).toContain('The lease changed after it was sent.');
    expect(beside).toContain('Send again');
    expect(beside).not.toContain('Copy signing link');
    // The page shows the lease as it reads now, with nobody's signature on it.
    expect(paper).toContain('As a home and an office.');
    expect(paper).toContain('Alex Rivera Tenant');
    expect(paper).not.toContain('Oct 1');
  });

  it('asks for an owner first when the property has none, as nobody could sign for one', async () => {
    fixture.lease.eSignStatus = 'NOT_SENT';
    const { property } = fixture.lease.unit as { property: { ownerId: string | null } };
    expect((await agreementTab()).beside).toContain('Send for signature');
    property.ownerId = null;
    fixture.owners = [{ id: 'olive', name: 'Olive Tran', email: 'olive@example.com' }];
    const { beside } = await agreementTab();
    expect(beside).toContain('No owner on this property.');
    expect(beside).toContain('Choose an owner');
    expect(beside).toContain('Olive Tran');
    expect(beside).not.toContain('Send for signature');
    // A lease that is over is not sent, whoever owns the property.
    fixture.lease.status = 'ENDED';
    expect((await agreementTab()).beside).not.toMatch(/Choose an owner|No owner/);
  });

  it('goes back to the builder while nothing has come of the lease, else edits its terms', async () => {
    fixture.agreement = frozen();
    fixture.lease.eSignStatus = 'SENT';
    fixture.written = { draft: leaseDraft(withTenant) };
    fixture.reopenable = true;
    let { beside } = await agreementTab();
    expect(beside).toContain('Edit lease');
    expect(beside).not.toContain('Edit terms');
    fixture.reopenable = false;
    ({ beside } = await agreementTab());
    expect(beside).toContain('Edit terms');
    // Signed ones too: what both sides agreed to later has to go somewhere.
    fixture.agreement = null;
    fixture.lease.eSignStatus = 'SIGNED';
    ({ beside } = await agreementTab());
    expect(beside).toContain('Edit terms');
    expect(beside).toContain('Record notice');
    expect(beside).toContain('terminate lease');
  });

  it('opens its terms as they are today, with the months a change can count from', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-10T12:00:00Z') });
    Object.assign(fixture.lease, {
      ...{ monthlyRent: '1850', term: 'FIXED_THEN_MONTHLY', petDeposit: '300' },
      ...{ occupants: 'Casey Rivera', prorateLastMonth: false },
      // Its columns say May's rent: the hourly step that follows it has not run.
      rentSteps: [
        { from: '2025-12-01', rent: '1850', dueDay: 1 },
        { from: '2026-06-01', rent: '1900', dueDay: 1 },
        { from: '2026-09-01', rent: '1900', dueDay: 5 },
      ],
      charges: ['2026-05-01', '2026-06-01'].map((due) => ({
        ...{ id: due, kind: 'RENT', amount: '1850', originalAmount: null, dueDate: day(due) },
        ...{ coversThrough: null, description: `rent:lease-1:${due.slice(0, 7)}` },
      })),
    });
    const { first } = await agreementTab();
    expect(fixture.form).toEqual({
      leaseId: 'lease-1',
      values: {
        ...{ startDate: '2025-12-01', endDate: '2026-11-30', term: 'FIXED_THEN_MONTHLY' },
        ...{ monthlyRent: '1900', rentDueDay: '1', lateFee: '75', graceDays: '5' },
        ...{ deposit: '1850', petDeposit: '300', moveInFee: '', occupants: 'Casey Rivera' },
        ...{ prorateFirstMonth: 'yes', prorateLastMonth: 'no' },
      },
      days: expect.arrayContaining(['2026-05-01', '2026-07-01', '2026-09-05', '2027-06-05']),
      ...{ usual: '2026-07-01', today: '2026-06-10', signing: null },
    });
    expect(first).toContain('Rent $1,900 on the 1st From Sep 1, 2026: due on the 5th');
    expect(first).not.toContain('When signed');

    // Out to be signed, or signed here: the form has to know.
    fixture.agreement = frozen();
    fixture.lease.eSignStatus = 'SENT';
    await agreementTab();
    expect(fixture.form).toMatchObject({ signing: 'sent' });
    fixture.agreement = frozen({ signedAt: day('2025-11-18') });
    fixture.lease.eSignStatus = 'SIGNED';
    await agreementTab();
    expect(fixture.form).toMatchObject({ signing: 'signed' });
    // Not started, it is another rent from the first day on.
    fixture.lease.startDate = day('2026-07-01');
    fixture.lease.rentSteps = null;
    fixture.lease.charges = [];
    await agreementTab();
    expect(fixture.form).toMatchObject({ usual: null });
  });

  it('says a rent that is planned, wherever it says the rent, and can take it back', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-10T12:00:00Z') });
    fixture.lease.rentSteps = [
      { from: '2025-12-01', rent: '1850', dueDay: 1 },
      { from: '2026-09-01', rent: '1900', dueDay: 1 },
      { from: '2027-02-01', rent: '2000', dueDay: 1 },
    ];
    const says = 'From Sep 1, 2026: $1,900';
    let tab = await agreementTab();
    expect(tab.first).toContain(`Rent $1,850 on the 1st ${says}`);
    expect(tab.html).toContain(`aria-label="Remove: ${says}"`);
    // The lease is over by then, so that one says nothing.
    expect(tab.first).not.toContain('$2,000');
    expect(text(await render())).toContain(
      'Monthly rent $1,850 Due on the 1st · $1,900 from Sep 1 ',
    );
    expect(text(await render({ tab: 'payments' }))).toContain(
      `Rent $1,850 · due on the 1st ${says}`,
    );
    // Ended before it came, there is nothing to announce and nothing to take back.
    Object.assign(fixture.lease, { status: 'ENDED', moveOutDate: day('2026-06-01') });
    fixture.lease.endDate = day('2026-06-01');
    tab = await agreementTab();
    expect(tab.html).not.toMatch(/Remove: |\$1,900/);
  });

  it('says what they signed beside what has changed since', async () => {
    const signedAt = day('2025-11-18');
    const { snapshot } = frozen();
    fixture.agreement = frozen({
      signedAt,
      snapshot: {
        ...snapshot,
        ...{ startDate: '2025-12-01T00:00:00.000Z', endDate: '2026-11-30T00:00:00.000Z' },
        ...{ monthlyRent: '1800', rentDueDay: 1, lateFee: '50', graceDays: 5 },
        ...{ deposit: '1850', petDeposit: '0', occupants: null },
        wizard: leaseDraft({ ...withTenant, endOption: 'full-year', options: [] }),
      },
    });
    fixture.lease.occupants = 'Casey Rivera';
    // Whoever signed it is somebody else than who lives there now.
    const { parties } = fixture.agreement as ReturnType<typeof frozen>;
    const [party] = parties;
    let { first } = await agreementTab();
    expect(first).toContain('Rent $1,850 on the 1st When signed: $1,800 Deposit $1,850 Late fee');
    expect(first).toContain('When signed: $50 after 5 days Occupants Casey Rivera');
    expect(first).toContain('Casey Rivera When signed: none');
    expect(first.match(/When signed/g)).toHaveLength(3);
    const kept = fixture.agreement as { snapshot: object };
    fixture.agreement = {
      ...kept,
      snapshot: { ...kept.snapshot, parties: [{ ...party, tenantId: 'tenant-2' }] },
    };
    ({ first } = await agreementTab());
    expect(first).toContain(`Tenants Alex Rivera When signed: ${party.expectedName} Occupants`);
    // Voided since, or not signed by everybody: then nothing was agreed on.
    for (const over of [{ supersededAt: signedAt }, { signedAt: null }]) {
      fixture.agreement = { ...(fixture.agreement as object), signedAt, ...over };
      ({ first } = await agreementTab());
      expect(first).not.toContain('When signed');
    }
  });

  it('says which home they signed for once it is for another one', async () => {
    const { snapshot } = frozen();
    const property = { ...(fixture.lease.unit as { property: object }).property, name: 'Oak Row' };
    fixture.agreement = frozen({
      signedAt: day('2025-11-18'),
      snapshot: { ...snapshot, property, unit: { id: 'unit-2', number: '7' } },
    });
    const says = 'When signed: Oak Row 7';
    expect((await agreementTab()).first).toContain(`Home Maple Court 4B ${says} `);
    expect(await unitCard()).toContain(`214 Maple Ave, Austin TX 78704 ${says}`);
    fixture.lease.unitId = 'unit-2';
    expect((await agreementTab()).first).not.toMatch(/ Home |Oak Row/);
    expect(await unitCard()).not.toContain('When signed');
  });

  it('prints an older lease from its own records and names what was left blank', async () => {
    fixture.lease.termsSnapshot = {
      items: [
        {
          id: 'clause-1',
          section: 'CLAUSE',
          title: 'Security deposit',
          body: 'Deposit: {{security_deposit}}',
        },
      ],
    };
    const { beside, paper } = await agreementTab();
    expect(paper).toContain('Home 214 Maple Ave, Unit 4B, Austin, TX 78704');
    expect(paper).toContain('Rent 1st of each month $1,850.00');
    expect(paper).toContain('Deposit: [Security deposit]');
    // Nobody knows who signed or when, so there is no signature block to fill in.
    expect(paper).not.toContain('Signatures');
    expect(beside).toContain('Signed Nov 18, 2025 · PDF not stored');
    expect(beside).toContain('Template Texas lease');
    fixture.lease.termsSnapshot = null;
    expect((await agreementTab()).paper).toContain('No lease wording here.');
  });

  it('has the file of a lease that was signed elsewhere in the place of its wording', async () => {
    Object.assign(fixture.lease, { eSignStatus: 'SIGNED_ELSEWHERE', signedAt: null });
    fixture.leaving = [];
    let { html, beside, paper } = await agreementTab();
    expect(html).toContain('Signed outside the app');
    expect(beside).toContain('Upload a copy');
    expect(paper).toContain('No lease wording here.');
    // It can't be printed or sent, because the app doesn't know what it says.
    expect(html).not.toContain('/leases/lease-1/print');
    expect(beside).not.toMatch(/Not signed|Take (this lease )?back/);
    // Its terms were typed in, so they can be put right, and it can be taken away.
    expect(beside).toContain('Edit terms');
    expect(beside).toContain('Remove lease');
    expect(beside).not.toMatch(/Send|Copy signing link/);

    const page = { ...signedPdf, _count: { agreementFiles: 0 } };
    // The newest of them comes first from the database.
    fixture.lease.documents = [
      { ...page, id: 'doc-notes', name: 'Keys.docx', mimeType: 'application/msword' },
      { ...page, id: 'doc-photo', name: 'Last page.jpg', mimeType: 'image/jpeg' },
      { ...page, name: 'Rivera lease 2025.pdf' },
    ];
    fixture.lease.signedAt = day('2025-11-18');
    fixture.leaving = null;
    const tab = await agreementTab();
    ({ html, beside, paper } = tab);
    expect(beside).toContain('Signed Nov 18, 2025');
    expect(paper).toMatch(
      /Rivera lease 2025\.pdf\s+Preview\s+Download\s+Last page\.jpg\s+Preview\s+Download\s+Keys\.docx\s+Download/,
    );
    expect(html).toMatch(
      /<iframe src="\/api\/files\/doc-signed\/preview#[^"]+" title="Rivera lease 2025\.pdf"/,
    );
    expect(html).toContain('<img src="/api/files/doc-photo/preview" alt="Last page.jpg"');
    expect(html).not.toContain('/api/files/doc-notes/preview');
    // Once is enough.
    expect(beside).not.toContain('Rivera lease 2025.pdf');
    expect(tab.first).not.toMatch(/Upload a copy|Remove lease/);
    expect(tab.first).toContain('Add a file');
  });

  it('can be signed by hand instead, before it is sent and while it is out', async () => {
    Object.assign(fixture.lease, { eSignStatus: 'NOT_SENT', signedAt: null });
    const wizard = leaseDraft({ ...withTenant, lessorName: 'Harbor Homes LLC' });
    fixture.written = { draft: wizard };
    fixture.lease.termsSnapshot = frozen().snapshot.termsSnapshot;
    let tab = await agreementTab();
    expect(tab.first).toContain('Send for signature Signed on paper Print');
    expect(tab.html).toContain('href="/leases/lease-1/print"');
    expect(tab.beside).not.toContain('Take back');

    fixture.agreement = frozen();
    fixture.lease.eSignStatus = 'PARTIALLY_SIGNED';
    tab = await agreementTab();
    expect(tab.first).toContain('Signed on paper Take back Print');

    // It was, so all of that can be said again.
    fixture.agreement = null;
    fixture.lease.eSignStatus = 'SIGNED_ELSEWHERE';
    tab = await agreementTab();
    expect(tab.first).toContain('Add a file Signing date Not signed Print');
    expect(tab.first).toContain('Upload a copy');
  });

  it('takes a lease that was over when it was entered away again', async () => {
    Object.assign(fixture.lease, {
      ...{ status: 'ENDED', eSignStatus: 'SIGNED_ELSEWHERE', signedAt: null },
    });
    fixture.leaving = [];
    const { beside } = await agreementTab();
    expect(beside).toContain('Remove lease');
    expect(beside).not.toMatch(/terminate|discard|activate/);
  });

  it('shows a draft as it stands, to continue or delete', async () => {
    Object.assign(fixture.lease, { status: 'DRAFT', eSignStatus: 'NOT_SENT', signedAt: null });
    const draft = leaseDraft();
    fixture.written = { draft };
    fixture.open = { draft };
    let tab = await agreementTab();
    expect(tab.html).toContain('href="/leases/new?draft=lease-1"');
    expect(tab.paper).toContain('Landlord Synthetic Rentals');
    expect(tab.beside).toContain('Delete draft');
    // Nobody is asked to sign a draft. By hand they can, and then it starts.
    expect(tab.first).toContain('Signatures Not sent Signed on paper Print');
    expect(tab.beside).not.toMatch(/Send for|Edit terms|Record notice|activate|terminate/);
    // Sent before, so there is a copy to keep.
    fixture.agreement = frozen({ supersededAt: day('2026-10-03') });
    tab = await agreementTab();
    expect(tab.beside).toContain('discard lease');
    expect(tab.beside).not.toContain('Delete draft');
    // Made without the builder, so it can also start as it is.
    fixture.agreement = null;
    fixture.written = null;
    tab = await agreementTab();
    expect(tab.beside).toContain('activate lease');
  });

  it('has the house rules, which are only read before it starts', async () => {
    const quiet = {
      ...{ id: 'quiet', title: 'Quiet hours', text: 'No loud music.', files: [], place: 'all' },
      ...{ startsOn: '2026-01-05', told: { mail: null, missed: '', again: false, ever: false } },
    };
    const none = { rules: [], places: [], email: false, today: '2026-06-01' };
    fixture.rules = none;
    let tab = await agreementTab();
    expect(tab.first).toContain('Texas lease House rules Add rule Notice Record notice');
    fixture.rules = { ...none, rules: [quiet] };
    tab = await agreementTab();
    expect(tab.first).toMatch(/House rules Add rule Quiet hours Since Jan 5 .*No loud music\./);
    // They are asked for with the lease, and emails are offered where they can go out.
    for (const [mode, email] of [
      ['off', false],
      ['sandbox', true],
      ['live', true],
    ] as const) {
      Object.assign(fixture, { mode, asked: [] });
      await agreementTab();
      const now = expect.any(Date);
      expect(fixture.asked).toContainEqual(['org-1', 'lease-1', { now, email }]);
    }

    Object.assign(fixture.lease, { status: 'DRAFT', eSignStatus: 'NOT_SENT', signedAt: null });
    tab = await agreementTab();
    expect(tab.first).toMatch(/House rules All → Quiet hours Since Jan 5 No loud music\./);
    expect(tab.html).toContain('href="/leases/rules"');
    expect(tab.first).not.toContain('Add rule');
    fixture.rules = none;
    expect((await agreementTab()).first).not.toContain('House rules');
    // Everywhere else on the page there is no need for them.
    fixture.asked = [];
    await render();
    expect(fixture.asked).not.toContainEqual(expect.arrayContaining(['lease-1', { email: true }]));
  });

  it('charges a renewal only for what the landlord does not hold yet', async () => {
    Object.assign(fixture.lease, { status: 'DRAFT', eSignStatus: 'NOT_SENT', signedAt: null });
    fixture.open = {
      draft: leaseDraft({ ...withTenant, heldDeposit: '1400', monthlyRent: '1600' }),
    };
    const overview = text(await render());
    // The $200 deposit increase and January's rent.
    expect(overview).toContain('Due at start $1,800 ');
    expect(overview).toContain('Next rent $1,600 Due Feb 1, 2035');
    expect(overview).toContain('No charges until the lease starts.');
  });

  it('shows no move-out and nothing to come on a lease that was called off', async () => {
    const { startDate } = fixture.lease;
    Object.assign(fixture.lease, { status: 'TERMINATED', moveOutDate: startDate });
    const overview = text(await render());
    expect(overview).toContain('Never started');
    expect(overview).toContain('Move-out —');
    expect(overview).toContain('No charges.');
  });

  it('offers to put the end of a lease right, and nothing that is over', async () => {
    const days = { value: '2026-06-10', min: '2025-12-01', max: '2026-07-01' };
    const reopen = { draft: false, rent: true, autopay: [] };
    Object.assign(fixture.lease, { status: 'ENDED', moveOutDate: day('2026-06-10') });
    fixture.ending = { days, reopen };
    let { first } = await agreementTab();
    expect(first).toContain('Move-out Edit Last day Jun 10, 2026');
    expect(first).toContain('Reopen lease');
    expect(first).not.toMatch(/Edit terms|Edit lease|Record notice|terminate|activate|No notice/);
    const now = expect.any(Date);
    expect(fixture.asked).toContainEqual(['ending', 'org-1', 'lease-1', { now, money: true }]);
    fixture.who = { role: 'HELPER', areas: ['LEASING'] };
    expect((await agreementTab()).first).toContain('Reopen lease');
    expect(fixture.asked).toContainEqual(['ending', 'org-1', 'lease-1', { now, money: false }]);
    fixture.who = { role: 'MANAGER' };

    // Somebody has moved in since. When they left can still be put right.
    fixture.lease.noticeGivenAt = day('2026-05-02');
    fixture.ending = { days, reopen: null };
    ({ first } = await agreementTab());
    expect(first).toContain('Move-out Edit Notice given May 2, 2026 Last day Jun 10, 2026');
    expect(first).not.toContain('Reopen');

    // An older one says no day of its own, so they left at its end.
    Object.assign(fixture.lease, { moveOutDate: null, noticeGivenAt: null });
    fixture.ending = { days: { ...days, value: '2026-11-30' }, reopen };
    ({ first } = await agreementTab());
    expect(first).toContain('Move-out Edit Last day Nov 30, 2026');

    // They went on with the next one, and nobody left.
    fixture.ending = { days: null, reopen: null };
    ({ first } = await agreementTab());
    expect(first).not.toMatch(/Move-out|Last day|Reopen/);

    // Called off before anybody had signed.
    Object.assign(fixture.lease, {
      ...{ status: 'TERMINATED', eSignStatus: 'NOT_SENT', signedAt: null },
      moveOutDate: fixture.lease.startDate,
    });
    fixture.ending = { days: null, reopen: { draft: true, rent: false, autopay: [] } };
    ({ first } = await agreementTab());
    expect(first).toContain('Reopen draft');
    expect(first).not.toMatch(/Move-out|Last day/);
  });

  it('asks how it ended only where that is shown', async () => {
    fixture.lease.status = 'ENDED';
    await render();
    await render({ tab: 'payments' });
    fixture.lease.status = 'ACTIVE';
    await agreementTab();
    expect(fixture.asked).not.toContainEqual(expect.arrayContaining(['ending']));
  });
});

/** What the overview says about the home. */
const unitCard = async () => {
  const html = await render();
  return shown(html.slice(html.indexOf('id="lease-unit"') - 50).split('</section>')[0]);
};

describe('lease workspace', () => {
  it('defaults to a compact overview with identity, people, terms and contextual links', async () => {
    const html = await render({ tab: 'unknown' });
    expect(html).toMatch(/aria-current="page"[^>]*>Overview/);
    for (const id of ['lease-unit', 'lease-tenants']) expect(html).toContain(`id="${id}"`);
    for (const words of ['Dec 1, 2025', 'Nov 30, 2026', '$1,850', 'No notice given'])
      expect(text(html)).toContain(words);
    expect(html).toContain('/properties/property-1/units/unit-1');
    expect(html).toContain('/tenants/tenant-1');
    expect(html).not.toContain('Edit lease terms');
    expect(html).not.toContain('Upload lease document');
    expect(html).not.toContain('terminate lease');
  });

  it('can go to another home, unless it renews one that stays or never began', async () => {
    const offers = async () => (await unitCard()).includes('Unit Change Maple Court · Unit 4B');
    expect(await offers()).toBe(true);
    fixture.lease.status = 'ENDED';
    expect(await offers()).toBe(true);
    // Called off before anybody lived there.
    Object.assign(fixture.lease, { status: 'TERMINATED', endDate: day('2025-11-20') });
    expect(await offers()).toBe(false);
    Object.assign(fixture.lease, { status: 'DRAFT', eSignStatus: 'NOT_SENT', signedAt: null });
    fixture.written = { draft: leaseDraft() };
    expect(await offers()).toBe(true);
    fixture.written = { draft: leaseDraft(), renewId: 'lease-0' };
    expect(await offers()).toBe(false);
  });

  it('has everyone who lives there, since when, and who has left', async () => {
    const on = (id: string, name: string, change: object = {}) => ({
      ...{ tenantId: id, isPrimary: false, joinedOn: null },
      tenant: { id, name, email: null },
      ...change,
    });
    fixture.lease.tenants = [
      ...(fixture.lease.tenants as object[]),
      on('tenant-2', 'Casey Rivera', { joinedOn: day('2026-02-01') }),
    ];
    fixture.lease.formerTenants = [on('tenant-3', 'Sam Reed', { leftOn: day('2026-03-15') })];
    fixture.people = {
      ...{ today: '2026-10-22', start: '2025-12-01', last: null, started: true },
      ...{ people: ['tenant-1', 'tenant-2'], signing: null, signers: [], later: [] },
      renters: ['Alex Rivera', 'Casey Rivera', 'Sam Reed'].map((name, index) => ({
        ...{ id: `tenant-${index + 1}`, name, since: '2025-12-01' },
        ...{ left: index === 2 ? '2026-03-15' : null, autopay: false },
      })),
    };
    const html = await render();
    const card = html.slice(html.indexOf('id="lease-tenants"'));
    expect(text(card)).toContain('Tenants Add AR Alex Rivera Primary alex@example.com');
    expect(text(card)).toContain('Casey Rivera No email Since Feb 1, 2026');
    expect(text(card)).toContain('Sam Reed No email Moved out Mar 15, 2026');
    for (const name of ['Alex Rivera', 'Casey Rivera', 'Sam Reed'])
      expect(card).toContain(`aria-label="More about ${name}"`);
    const now = expect.any(Date);
    expect(fixture.asked).toContainEqual(['people', 'org-1', 'lease-1', { now, money: true }]);

    // How somebody pays is nothing for a helper without the books.
    fixture.who = { role: 'HELPER', areas: ['LEASING'] };
    await render();
    expect(fixture.asked).toContainEqual(['people', 'org-1', 'lease-1', { now, money: false }]);
    // It is asked for where it is shown, and while there is something to be done about it.
    fixture.asked = [];
    fixture.people = null;
    await render({ tab: 'activity' });
    fixture.lease.status = 'ENDED';
    const over = await render();
    expect(fixture.asked.filter((asked) => (asked as unknown[])[0] === 'people')).toEqual([]);
    expect(over).not.toContain('aria-label="Add tenant"');
    expect(text(over)).toContain('Sam Reed No email Moved out Mar 15, 2026');
  });

  it('leads to how the home was as they moved in and out', async () => {
    expect(await render()).not.toContain('id="lease-condition"');
    const line = { leaseId: 'lease-1', who: ['Alex Rivera'], due: false };
    fixture.condition = [
      {
        ...line,
        at: 'MOVE_IN',
        progress: {
          at: 'MOVE_IN',
          photos: 12,
          notes: 1,
          confirmed: { LANDLORD: '2025-12-02', TENANT: null },
          closed: false,
        },
      },
      { ...line, at: 'MOVE_OUT', progress: null },
    ];
    const html = await render();
    const section = html.slice(html.indexOf('id="lease-condition"'));
    expect(text(section)).toContain('Condition Move-in Waiting for tenant Move-out Not started');
    expect(section).toContain('href="/leases/lease-1/condition?at=move-in"');
    expect(section).toContain('href="/leases/lease-1/condition?at=move-out"');
    expect(fixture.asked).toContainEqual([
      { organizationId: 'org-1', side: 'LANDLORD', id: 'user-owner' },
      'lease-1',
    ]);
    // A draft has nobody in it yet, and the other tabs have no place for it.
    fixture.asked = [];
    await render({ tab: 'documents' });
    fixture.lease.status = 'DRAFT';
    await render();
    expect(fixture.asked.filter((asked) => (asked as unknown[])[0] !== 'notes')).toEqual([]);
  });

  it('has what the team wrote down about it, by the day it was for whoever reads it', async () => {
    const note = { id: 'n1', text: 'Pays by check', by: 'Jo Park', on: '2026-12-05', edited: true };
    const card = (html: string) => html.slice(html.indexOf('id="notes"')).split('</section>')[0];
    const asked = () => fixture.asked.filter((one) => (one as unknown[])[0] === 'notes');
    const about = { leaseId: 'lease-1' };
    expect(shown(`<${card(await render())}`).trim()).toBe('Notes Add');
    fixture.notes = [note];
    fixture.who = { role: 'MANAGER', zone: 'America/Chicago' } as typeof fixture.who;
    fixture.asked = [];
    expect(text(card(await render()))).toContain('Pays by check Dec 5, 2026 · Jo Park · Edited');
    expect(asked()).toEqual([['notes', 'org-1', about, { zone: 'America/Chicago' }]]);
    // A draft can have some as well.
    Object.assign(fixture.lease, { status: 'DRAFT', eSignStatus: 'NOT_SENT', signedAt: null });
    expect(text(await render())).toContain('Pays by check');
    // They stand on that page alone, and nowhere are they looked up for nothing.
    fixture.lease.status = 'ACTIVE';
    fixture.asked = [];
    for (const tab of ['agreement', 'documents', 'payments', 'activity'])
      expect(await render({ tab })).not.toContain('Pays by check');
    expect(asked()).toEqual([]);
  });

  it('says that its notes go with it', async () => {
    const note = { text: 'Pays by check', by: 'Jo Park', on: '2026-12-05', edited: false };
    fixture.notes = [
      { ...note, id: 'n1' },
      { ...note, id: 'n2' },
    ];
    Object.assign(fixture.lease, { eSignStatus: 'SIGNED_ELSEWHERE', signedAt: null });
    fixture.leaving = [];
    expect((await agreementTab()).beside).toContain('charges, files and notes go too');
    Object.assign(fixture.lease, { status: 'DRAFT', eSignStatus: 'NOT_SENT' });
    fixture.leaving = null;
    const draft = leaseDraft();
    Object.assign(fixture, { written: { draft }, open: { draft } });
    expect((await agreementTab()).beside).toContain('its 2 notes');
  });

  it('says what is held of the deposit, and later what became of it', async () => {
    const seen = async (deposit: Partial<DepositLine & { recorded: boolean }>) => {
      fixture.deposit = {
        leaseId: 'lease-1',
        who: ['Alex Rivera'],
        left: null,
        due: null,
        cents: 210_000,
        short: 0,
        sent: null,
        recorded: true,
        ...deposit,
      };
      const html = await render();
      return html.slice(html.indexOf('id="lease-deposit"')).split('</section>')[0];
    };
    expect(await render()).not.toContain('id="lease-deposit"');
    const section = await seen({});
    expect(text(section).trim()).toMatch(/Deposit Statement .*Held \$2,100\.00$/);
    expect(section).toContain('href="/leases/lease-1/deposit"');
    const now = { now: expect.any(Date) };
    expect(fixture.asked).toContainEqual(['org-1', 'lease-1', now]);
    expect(text(await seen({ recorded: false })).trim()).toMatch(/Held Not recorded$/);
    const open = await seen({ left: '2026-12-20', due: isoDay(new Date()) });
    expect(text(open).trim()).toMatch(/Held \$2,100\.00 Return by \w+ \d+, 20\d\d$/);
    expect(open).not.toContain('past');
    expect(await seen({ left: '2026-11-20', due: '2026-12-20' })).toMatch(
      /<dd class="[^"]*past[^"]*">Dec 20, 2026<\/dd>/,
    );
    const sent = { due: null, sent: '2027-01-04' };
    expect(text(await seen({ ...sent, cents: 76_250 })).trim()).toMatch(
      /Returned \$762\.50 Sent Jan 4, 2027$/,
    );
    expect(text(await seen({ ...sent, cents: 0, short: 15_000 })).trim()).toMatch(
      /Still owed \$150\.00 Sent Jan 4, 2027$/,
    );
  });

  it('heads the lease with its term, place, rent, payments state and an expiry warning', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-22T12:00:00Z'));
    const html = await render().finally(() => vi.useRealTimers());
    expect(text(html)).toContain('Alex Rivera · Dec 1, 2025 – Nov 30, 2026 · $1,850/mo');
    expect(html).not.toContain('Online payments');
    expect(html).toContain('href="/leases"');
    expect(html).toContain('Active · ends in 39 days');
    expect(html).toContain('Month 11 of 12');
    expect(html).toContain('href="/tenants/tenant-1"');
  });

  it('counts and dates by the day it is where somebody reads', async () => {
    // Eight in the evening of October 21 in Chicago.
    const evening = new Date('2026-10-22T01:00:00Z');
    const note = { kind: 'NOTE', tenant: null, actorName: 'Jordan Mills', createdAt: evening };
    fixture.lease.events = [{ ...note, message: 'Called about the renewal' }];
    fixture.lease.documents = [{ ...signedPdf, createdAt: evening }];
    fixture.deposit = {
      ...{ leaseId: 'lease-1', who: ['Alex Rivera'], left: '2026-09-21', due: '2026-10-21' },
      ...{ cents: 210_000, short: 0, sent: null, recorded: true },
    };
    const seen = async (zone?: string) => {
      fixture.who = { role: 'MANAGER', ...(zone && { zone }) } as typeof fixture.who;
      const overview = await render();
      const activity = shown(await render({ tab: 'activity' }));
      await render({ tab: 'documents' });
      const noted = /Called about the renewal (Oct \d+)/;
      return {
        ends: /ends in \d+ days/.exec(overview)?.[0],
        late: /<dd([^>]*)>Oct 21, 2026/.exec(overview)?.[1].includes('past'),
        files: fixture.files.map(({ uploaded }) => uploaded),
        noted: noted.exec(shown(overview))?.[1],
        listed: noted.exec(activity)?.[1],
      };
    };
    vi.useFakeTimers({ toFake: ['Date'], now: evening });
    expect(await seen('America/Chicago')).toEqual({
      ends: 'ends in 40 days',
      late: false,
      ...{ noted: 'Oct 21', listed: 'Oct 21', files: ['Oct 21, 2026'] },
    });
    expect(await seen()).toEqual({
      ends: 'ends in 39 days',
      late: true,
      ...{ noted: 'Oct 22', listed: 'Oct 22', files: ['Oct 22, 2026'] },
    });
  });

  it('says how far it is, and when it was signed, by that day as well', async () => {
    // Eight in the evening of November 30 in Chicago. From December on it goes from month to month.
    const evening = new Date('2026-12-01T02:00:00Z');
    Object.assign(fixture.lease, {
      ...{ term: 'FIXED_THEN_MONTHLY', monthlyFrom: day('2026-12-01'), signedAt: evening },
    });
    // A day that was typed, and a moment of the evening before it.
    const event = { tenant: null, actorName: 'Jordan Mills', message: null };
    fixture.lease.events = [
      { ...event, kind: 'NOTE', message: 'Signed it at the office', createdAt: evening },
      { ...event, kind: 'COMPLETED', createdAt: day('2026-12-01') },
    ];
    vi.useFakeTimers({ toFake: ['Date'], now: evening });
    const seen = async (zone?: string) => {
      fixture.who = { role: 'MANAGER', ...(zone && { zone }) } as typeof fixture.who;
      fixture.asked = [];
      const overview = shown(await render());
      const asked = fixture.asked.filter((one) => JSON.stringify(one).includes('"zone"')).length;
      const activity = shown(await render({ tab: 'activity' }));
      return {
        term: /Alex Rivera · (.*?) · \$1,850/.exec(overview)?.[1],
        month: /Month \d+( of \d+)?/.exec(overview)?.[0],
        banner: /Signed (Nov|Dec) \d+, 2026 · PDF not stored/.exec(overview)?.[0],
        beside: shown(await render({ tab: 'agreement' })).match(/Signed (Nov|Dec) \d+, 2026/g),
        // The deposit, the condition reports and the notes count from it as well.
        asked,
        noteFirst: activity.indexOf('Signed it') < activity.indexOf('fully signed'),
      };
    };
    expect(await seen('America/Chicago')).toEqual({
      ...{ term: 'Dec 1, 2025 – Nov 30, 2026', month: 'Month 12 of 12' },
      banner: 'Signed Nov 30, 2026 · PDF not stored',
      beside: ['Signed Nov 30, 2026', 'Signed Nov 30, 2026'],
      ...{ asked: 3, noteFirst: false },
    });
    expect(await seen()).toEqual({
      ...{ term: 'Month to month since Dec 1, 2026', month: 'Month 13' },
      banner: 'Signed Dec 1, 2026 · PDF not stored',
      beside: ['Signed Dec 1, 2026', 'Signed Dec 1, 2026'],
      ...{ asked: 0, noteFirst: true },
    });
  });

  it('leads to the lease that follows instead of asking to renew again', async () => {
    fixture.next = { id: 'lease-2', startDate: new Date('2026-12-01T00:00:00Z') };
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-10-22T12:00:00Z'));
      let html = await render();
      expect(html).toContain('href="/leases/lease-2"');
      expect(html).toContain('Next lease');
      expect(html).not.toContain('Renew lease');
      expect(html).not.toContain('ends in 39 days');
      vi.setSystemTime(new Date('2026-12-22T12:00:00Z'));
      html = await render();
      expect(html).toContain('>Ended</span>');
    } finally {
      vi.useRealTimers();
      fixture.next = null;
    }
  });

  it('says that rent has stopped with the end date, until another lease takes over', async () => {
    const at = async (now: string, query = {}) => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) });
      return text(await render(query).finally(() => vi.useRealTimers()));
    };
    const stopped = 'No rent is charged after Nov 30, 2026 Keep month to month';
    expect(await at('2026-11-30T12:00:00Z')).not.toContain('Keep month to month');
    const html = await at('2026-12-22T12:00:00Z');
    expect(html).toContain(stopped);
    expect(html).toContain('Adds $1,850.00 for December 2026');
    // The home is somebody else's since the start of the month.
    const { unit } = fixture.lease as { unit: { leases: unknown[] } };
    unit.leases = [
      {
        status: 'ACTIVE',
        startDate: day('2026-12-01'),
        endDate: day('2027-11-30'),
        term: 'FIXED',
        moveOutDate: null,
      },
    ];
    expect(await at('2026-12-22T12:00:00Z')).not.toContain('Keep month to month');
  });

  it('goes on from month to month, and offers to add the months nobody was charged for', async () => {
    Object.assign(fixture.lease, {
      term: 'FIXED_THEN_MONTHLY',
      endDate: day('2026-08-31'),
      monthlyFrom: day('2026-12-01'),
    });
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T12:00:00Z') });
    try {
      for (const tab of ['overview', 'payments']) {
        const html = text(await render({ tab }));
        expect(html, tab).toContain('September – November 2026 not charged Add rent');
        expect(html, tab).not.toContain('Keep month to month');
      }
      const overview = text(await render());
      expect(overview).toContain('Month to month since Sep 1, 2026');
      expect(overview).toContain('Dec 1, 2025 – Aug 31, 2026');
      expect(overview).toContain('Next charge $1,850 Due Jan 1, 2027');
      expect(overview).not.toContain('No rent is charged');
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows a signature banner only when signing needs action', async () => {
    // Marked signed without a stored PDF or signing record: the banner offers the upload path.
    let html = await render();
    // Nothing is held up by it, so it has no color.
    expect(html).toMatch(/aria-label="Agreement signing"><p/);
    expect(html).toContain('Signed PDF unavailable');
    expect(html).toContain('Signed Nov 18, 2025 · PDF not stored');
    expect(html).toMatch(
      /aria-label="Upload PDF: add the signed agreement to the lease documents"[^>]*>Upload PDF<\/a>/,
    );
    // A stored signed lease needs no banner; its download stays one click away.
    fixture.lease.documents = [signedPdf];
    html = await render();
    expect(html).not.toContain('aria-label="Agreement signing"');
    expect(html).toContain('/api/files/doc-signed/download');
    // The latest sent copy wins: waiting for the landlord.
    fixture.agreement = frozen();
    html = await render();
    expect(html).toMatch(/aria-label="Agreement signing"><i [^>]*data-mark="way"/);
    expect(html).toContain('Awaiting signatures');
    expect(html).toContain('1 of 2 signed');
    fixture.agreement = null;
    fixture.lease.documents = [];
    fixture.lease.eSignStatus = 'NOT_SENT';
    html = await render();
    expect(html).toContain('Not sent for signature');
    expect(html).toMatch(/aria-label="Agreement signing"><i [^>]*data-mark="late"/);
    // The visible words lead the accessible name, which keeps the agreement context.
    expect(html).toMatch(
      /aria-label="Send for signature from the lease agreement"[^>]*>Send for signature<\/a>/,
    );
    // The Agreement tab holds the signatures, so no banner repeats them there.
    html = await render({ tab: 'agreement' });
    expect(html).not.toContain('aria-label="Agreement signing"');
  });

  it('puts terms, documents and activity beside the charges, and the full ledger on payments', async () => {
    const overview = await render({ tab: 'overview' });
    for (const value of [
      'id="lease-charges"',
      'View rent ledger',
      'id="lease-terms-card"',
      'View lease',
      'id="lease-documents-card"',
      'id="lease-activity-card"',
      'Lease created',
      'No notice given',
      '$75 after 5 days',
    ])
      expect(overview, `overview: ${value}`).toContain(value);
    const payments = await render({ tab: 'payments' });
    for (const value of [
      'Rent ledger',
      'Full ledger &amp; reminder review',
      '/leases/lease-1/ledger',
      'Payment terms',
      '$75 after 5 days',
    ])
      expect(payments, `payments: ${value}`).toContain(value);
  });

  it('has what can be otherwise for it than for all the others between its terms and its ledger', async () => {
    const list = 'aria-label="Settings for this lease"';
    expect(await render({ tab: 'payments' })).not.toContain(list);
    fixture.settings = {
      ...{ leaseId: 'lease-1', unitId: 'unit-1', tenants: [{ id: 'tenant-1', name: 'Alex Rivera' }] },
      lateFees: { on: true, graceDays: 5, cents: 7_500 },
      online: { on: false, takes: ['ach', 'card'] },
      autopays: [{ person: 'tenant-1', next: null, trouble: 'paused' }],
      onItsWay: false,
    };
    const html = await render({ tab: 'payments' });
    const order = ['id="lease-payment-terms"', list, 'Rent ledger'].map((part) =>
      html.indexOf(part),
    );
    expect(order).toEqual(order.toSorted((a, b) => a - b));
    expect(order).not.toContain(-1);
    expect(shown(html)).toContain(
      'Automatic late fees · $75 after 5 days of grace Online payments · by bank or card Autopay · Paused Turn off',
    );
    expect(fixture.asked).toContainEqual(['settings', fixture.lease, expect.any(Date)]);
    // Nobody looks for them where they aren't shown.
    fixture.asked = [];
    await render({ tab: 'overview' });
    expect(fixture.asked.flat()).not.toContain('settings');
  });

  it('includes the visible text in every labelled link’s accessible name', async () => {
    let found = 0;
    for (const eSignStatus of ['SIGNED', 'SENT', 'NOT_SENT']) {
      fixture.lease.eSignStatus = eSignStatus;
      fixture.lease.documents = [signedPdf];
      for (const tab of ['overview', 'agreement', 'documents', 'payments', 'activity']) {
        const html = await render({ tab });
        const labelled = [...html.matchAll(/<a [^>]*aria-label="([^"]+)"[^>]*>(.*?)<\/a>/g)];
        found += labelled.length;
        for (const [, label, inner] of labelled) {
          const text = inner
            .replace(/<span aria-hidden="true">.*?<\/span>/g, '')
            .replace(/<[^>]+>/g, '')
            .replace(/&amp;/g, '&')
            .trim();
          if (text) expect(label.toLowerCase(), `${tab}: "${text}"`).toContain(text.toLowerCase());
        }
      }
    }
    expect(found).toBeGreaterThan(10);
  });

  it('passes only serializable props to the client ledger rows', async () => {
    const hasFunction = (value: unknown): boolean =>
      typeof value === 'function' ||
      (Array.isArray(value)
        ? value.some(hasFunction)
        : value instanceof Date || value === null || typeof value !== 'object'
          ? false
          : Object.values(value).some(hasFunction));
    for (const tab of ['overview', 'payments']) {
      rowProps.length = 0;
      await render({ tab });
      expect(rowProps.length, tab).toBeGreaterThan(0);
      for (const props of rowProps) expect(hasFunction(props), tab).toBe(false);
      expect(rowProps[0].reminderHrefs).toEqual({
        'lease-1': '/leases/lease-1/ledger#reminder-review',
      });
    }
  });

  it('lists a lease that was uploaded, and gives every part of the page a name of its own', async () => {
    fixture.lease.documents = [
      { ...signedPdf, id: 'doc-scan', name: 'Lease from 2025.pdf', kind: 'LEASE' },
    ];
    const overview = await render({});
    const card = overview.slice(overview.indexOf('id="lease-documents-card"'));
    expect(card).toContain('Lease from 2025.pdf');
    expect(overview).not.toContain('No lease or addendums on file');
    const ids = (await render({ tab: 'activity' })).match(/\sid="[^"]+"/g) ?? [];
    expect(ids).toHaveLength(new Set(ids).size);
  });

  it('keeps documents and history in their own sections', async () => {
    fixture.lease.documents = [signedPdf];
    const documents = await render({ tab: 'documents' });
    expect(documents).toContain('Lease documents');
    expect(documents).toContain('Upload lease document');
    expect(documents).not.toContain('id="lease-activity-card"');
    fixture.lease.events = [
      {
        kind: 'SIGNED',
        tenant: null,
        actorName: 'Morgan Owner',
        message: 'Agreement v1; party cmxy4p99f000k7dp',
        createdAt: day('2025-11-18'),
      },
      {
        kind: 'NOTE',
        tenant: null,
        actorName: 'Jordan Mills',
        message: 'Back to a draft for changes',
        createdAt: day('2025-11-12'),
      },
    ];
    const activity = await render({ tab: 'activity' });
    // The name stands in the entry itself, so the date follows without it.
    expect(wordsOf(activity)).toContain('Signed · Morgan OwnerNov 18, 2025');
    expect(activity).toContain('<strong>Back to a draft for changes</strong>');
    expect(activity).toContain('Signed lease agreement.pdf uploaded');
    expect(activity).not.toContain('Lease created');

    // A lease from before its steps were kept still says so once a payment of it was put right.
    fixture.lease.events = [
      {
        kind: 'NOTE',
        tenant: null,
        actorName: 'Jordan Mills',
        message: 'Payment removed: $22.00 · Zelle · Dec 3, 2025',
        createdAt: day('2025-12-05'),
      },
    ];
    const noted = await render({ tab: 'activity' });
    expect(wordsOf(noted)).toContain(
      'Payment removed: $22.00 · Zelle · Dec 3, 2025Dec 5, 2025 · Jordan Mills',
    );
    expect(noted).toContain('<strong>Lease created</strong>');
  });

  it('derives tab, return and payment scope from the lease instead of supplied IDs', async () => {
    const html = await render({
      tab: 'payments',
      propertyId: 'wrong-property',
      unitId: 'wrong-unit',
    });
    expect(html).not.toContain('wrong-property');
    expect(html).not.toContain('wrong-unit');
    expect(html).toContain('/properties/property-1/leases?unit=unit-1');
    expect(html).toContain('/properties/property-1/payments?unit=unit-1');
    expect(html).toContain('propertyId=property-1&amp;unitId=unit-1&amp;tab=activity');
  });

  it('shows the full Rent ledger from the shared statement, not a three-row excerpt', async () => {
    const charge = (month: string, amount = '1850.00', description = `rent:lease-1:${month}`) => ({
      id: `c-${month}-${description}`,
      leaseId: 'lease-1',
      kind: description.startsWith('rent:') ? 'RENT' : 'OTHER',
      amount,
      dueDate: day(`${month}-01`),
      description,
    });
    fixture.lease.charges = [
      ...['2026-07', '2026-08', '2026-09', '2026-10'].map((m) => charge(m)),
      charge('2026-10', '75.00', 'Pet fee'),
    ];
    fixture.lease.payments = [
      {
        id: 'p-fail',
        leaseId: 'lease-1',
        amount: '1850.00',
        status: 'FAILED',
        paidAt: day('2026-10-04'),
        createdAt: day('2026-10-04'),
        providerReference: null,
      },
      ...['2026-07', '2026-08', '2026-09'].map((m) => ({
        id: `p-${m}`,
        leaseId: 'lease-1',
        amount: '1850.00',
        status: 'SUCCEEDED',
        paidAt: day(`${m}-02`),
        createdAt: day(`${m}-02`),
        providerReference: null,
      })),
      {
        id: 'p-part',
        leaseId: 'lease-1',
        amount: '500.00',
        status: 'SUCCEEDED',
        paidAt: day('2026-10-03'),
        createdAt: day('2026-10-03'),
        providerReference: null,
      },
    ];
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-15T12:00:00Z'));
    const html = await render({ tab: 'payments' }).finally(() => vi.useRealTimers());
    expect(html).toContain('Rent ledger');
    expect(html).toContain('data-testid="ledger-scope">Jul 2026 – Nov 2026<');
    // 4 × 1,850 + 75 due, minus 3 × 1,850 + 500 settled; the failed attempt never counts.
    expect(html).toContain('$1,425.00');
    expect(html).toMatch(/Last payment<\/dt><dd[^>]*>Oct 3, 2026<small>\$500\.00/);
    for (const text of [
      'July rent',
      'August rent',
      'September rent',
      'October rent',
      'Pet fee',
      'November rent',
    ])
      expect(html).toContain(text);
    expect(html).toContain('Balance $1,350.00');
    expect(html).toContain('Late · past grace');
    // Late charges open the lease's reminder review; nothing is sent from the ledger.
    expect(html).toContain('href="/leases/lease-1/ledger#reminder-review"');
    // Record payment opens on this lease, so a sibling term on the unit is never chosen instead.
    expect(html).toContain('/leases/lease-1?tab=payments&amp;record=1');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-15T12:00:00Z'));
    const overview = await render().finally(() => vi.useRealTimers());
    // A late balance is red, and leads with that state rather than the last payment date.
    expect(overview).toMatch(/<b data-late="">\$1,425<\/b><span>Past due<\/span>/);
  });

  it('counts everything that is due on the day of a move-in', async () => {
    const charge = (kind: string, amount: string, key: string) => ({
      id: key,
      leaseId: 'lease-1',
      kind,
      amount,
      dueDate: day('2025-12-01'),
      description: `setup:${key}:lease-1`,
      createdAt: day('2025-11-20'),
    });
    fixture.lease.charges = [
      charge('DEPOSIT', '1850.00', 'deposit'),
      charge('OTHER', '150.00', 'move-in-fee'),
    ];
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2025-11-22T12:00:00Z') });
    const overview = text(await render().finally(() => vi.useRealTimers()));
    // With the first rent, which is on nobody's ledger yet.
    expect(overview).toContain('Next charge $3,850 Due Dec 1, 2025');
    for (const name of ['December rent', 'Security deposit', 'Move-in fee'])
      expect(overview).toContain(name);
  });

  it('shows payment-only history and credit on an ended lease without inventing charges', async () => {
    fixture.lease.status = 'ENDED';
    fixture.lease.payments = [
      {
        id: 'p-only',
        leaseId: 'lease-1',
        amount: '100.00',
        status: 'SUCCEEDED',
        paidAt: day('2025-06-01'),
        createdAt: day('2025-06-01'),
        providerReference: 'manual:lease-1:2025-06-01',
      },
    ];
    const html = await render({ tab: 'payments' });
    expect(html).toContain('Credit on account');
    expect(html).toContain('No charges on this lease · $100.00 credit.');
    expect(html).toContain('Payment history (1 payment)');
    expect(html).toMatch(/<details[^>]* open=""/);
    expect(wordsOf(html)).toContain('Jun 1, 2025 · Cash or check');
    expect(html).toContain('$100.00 credit');
    expect(html).not.toContain('No charges due yet.');
    // What comes in, or was forgotten, can still be written down.
    expect(html).toContain('record=1');
  });
});

describe('for a helper who finds the tenants', () => {
  const helper = (...areas: Area[]): Member => ({ role: 'HELPER', areas });
  const note = (message: string, area: Area | null) => ({
    kind: 'NOTE',
    area,
    tenant: null,
    actorName: 'Jordan Mills',
    message,
    createdAt: day('2025-12-05'),
  });
  beforeEach(() => {
    fixture.lease.charges = [
      {
        id: 'charge-1',
        leaseId: 'lease-1',
        kind: 'RENT',
        amount: '1850.00',
        originalAmount: null,
        dueDate: day('2025-12-01'),
        coversThrough: null,
        description: 'rent:lease-1:2025-12',
        automatic: false,
        createdAt: day('2025-12-01'),
      },
    ];
    fixture.lease.payments = [
      {
        id: 'payment-1',
        leaseId: 'lease-1',
        amount: '612.34',
        status: 'SUCCEEDED',
        paidAt: day('2025-12-03'),
        createdAt: day('2025-12-03'),
        paidWith: 'CHECK',
        checkNumber: '1042',
      },
    ];
    fixture.lease.events = [
      note('Payment removed: $22.00 · Zelle · Dec 3, 2025', 'MONEY'),
      note('Back to a draft for changes', null),
    ];
    fixture.deposit = {
      leaseId: 'lease-1',
      who: ['Alex Rivera'],
      left: null,
      due: null,
      cents: 210_000,
      short: 0,
      sent: null,
      recorded: true,
    };
  });
  const tabs = (html: string) =>
    [...html.matchAll(/<a [^>]*href="[^"]*tab=(\w+)[^"]*"/g)].map(([, tab]) => tab);

  it('says what was agreed, and nothing of what was paid', async () => {
    fixture.who = helper('LEASING');
    // Also not where an address asks for it.
    for (const query of [{}, { tab: 'payments' }, { record: '1' }]) {
      const html = await render(query);
      const words = text(html);
      expect(tabs(html)).not.toContain('payments');
      expect(html).not.toMatch(
        /id="lease-(charges|deposit)"|\/ledger|record=1|payments\?|\/deposit/,
      );
      expect(words).not.toMatch(
        /612\.34|1042|22\.00|2,100|Balance|Past due|Last paid|Next charge/i,
      );
      expect(words).toContain('Monthly rent $1,850');
      expect(words).toContain('Late fee $75');
      expect(words).toContain('Back to a draft for changes');
      // What the lease says, once: the late fee is among the terms.
      expect(words.match(/Late fee/g)).toHaveLength(1);
    }
    expect(text(await render({ tab: 'activity' }))).not.toContain('Payment removed');
    // Nothing is worked out or posted for a page that doesn't show it.
    expect(fixture.post).not.toHaveBeenCalled();
    expect(fixture.asked).toEqual(
      expect.not.arrayContaining([['org-1', 'lease-1', { now: expect.any(Date) }]]),
    );
  });

  it('is the whole page for one who keeps the books as well', async () => {
    fixture.who = helper('LEASING', 'MONEY');
    const theirs = await render();
    fixture.who = { role: 'MANAGER' };
    expect(theirs).toBe(await render());
    expect(theirs).toContain('id="lease-charges"');
    expect(theirs).toContain('id="lease-deposit"');
    expect(text(theirs)).toContain('Payment removed: $22.00');
    expect(fixture.post).toHaveBeenCalledTimes(2);
  });

  it('says that nobody owns the property, which only a manager can put right', async () => {
    fixture.lease.eSignStatus = 'NOT_SENT';
    (fixture.lease.unit as { property: { ownerId: string | null } }).property.ownerId = null;
    fixture.owners = [{ id: 'olive', name: 'Olive Tran', email: 'olive@example.com' }];
    fixture.who = helper('LEASING', 'MONEY', 'REPAIRS');
    const { beside } = await agreementTab();
    expect(beside).toContain('No owner on this property.');
    expect(beside).not.toMatch(/Choose an owner|Olive|Send for signature/);
  });
});
