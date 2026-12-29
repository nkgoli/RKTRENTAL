import { describe, expect, it } from 'vitest';
import {
  countedFrom,
  daysUntil,
  documentGroup,
  formatFileSize,
  isRestrictedKind,
  lateLine,
  leasePeople,
  leaseStatusBadge,
  signatureBanner,
  signatureSummary,
  termProgress,
  type AgreementState,
} from '@/app/(manager)/leases/[id]/lease-view';
import { ledgerSummary } from '@/app/(manager)/leases/[id]/ledger/ledger-summary';
import { FREE } from '@/lib/storage/acts';

const day = (date: string) => new Date(`${date}T00:00:00Z`);
const fmt = (d: Date) => d.toISOString().slice(0, 10);
const base = {
  eSignStatus: 'SIGNED',
  signedAt: day('2025-11-18'),
  agreement: null,
  leaseFileId: null,
};
const party = (id: string, role: string, expectedName: string, signedAt: Date | null) => ({
  id,
  role,
  expectedName,
  fullName: signedAt && expectedName,
  signedAt,
});
const agreement = (over: Partial<AgreementState> = {}): AgreementState => ({
  signedAt: day('2026-10-02'),
  supersededAt: null,
  archiveStatus: 'ARCHIVED',
  landlord: 'Harbor Homes LLC',
  parties: [
    party('p1', 'TENANT', 'Alex Rivera', day('2026-10-01')),
    party('p2', 'OWNER', 'Morgan Owner', day('2026-10-02')),
  ],
  files: [{ slot: 'LEASE', documentId: 'doc-archived' }],
  ...over,
});
const waiting = agreement({
  signedAt: null,
  archiveStatus: 'AWAITING_SIGNATURES',
  parties: [
    party('p1', 'TENANT', 'Alex Rivera', day('2026-10-01')),
    party('p2', 'OWNER', 'Morgan Owner', null),
  ],
  files: [],
});

describe('lease header status', () => {
  const now = new Date('2026-10-22T15:00:00Z');
  const badge = (status: string, endDate: string) =>
    leaseStatusBadge({ status, endDate: day(endDate), term: 'FIXED' }, now);
  it('warns when an active lease ends within 60 days', () => {
    expect(daysUntil(day('2026-11-30'), now)).toBe(39);
    expect(badge('ACTIVE', '2026-11-30')).toEqual({
      tone: 'warning',
      label: 'Active · ends in 39 days',
    });
    expect(badge('ACTIVE', '2026-10-23').label).toBe('Active · ends in 1 day');
    expect(badge('ACTIVE', '2027-06-30')).toEqual({
      tone: 'success',
      label: 'Active',
    });
    expect(badge('ENDED', '2026-01-01').tone).toBe('neutral');
  });

  it('counts from the day it is where somebody reads', () => {
    const evening = new Date('2026-12-30T02:00:00Z');
    const lease = { status: 'ACTIVE', endDate: day('2026-12-31'), term: 'FIXED' as const };
    const label = (zone?: string, next?: { startDate: Date }) =>
      leaseStatusBadge(lease, evening, next, countedFrom(evening, zone, next)).label;
    expect(label('America/Chicago')).toBe('Active · ends in 2 days');
    expect(label()).toBe('Active · ends in 1 day');
    // The next one takes over by the day in UTC, and then this one is over for everybody.
    const next = { startDate: day('2026-12-30') };
    expect(label('America/Chicago', next)).toBe('Ended');
    expect(countedFrom(evening, 'America/Chicago', next)).toBe(evening);
    expect(countedFrom(evening, 'America/Chicago', { startDate: day('2026-12-31') })).toEqual(
      day('2026-12-29'),
    );
    expect(countedFrom(evening, 'America/Chicago', null)).toEqual(day('2026-12-29'));
  });

  it('never says that a month-to-month lease ends', () => {
    const lease = {
      status: 'ACTIVE',
      startDate: day('2026-10-22'),
      endDate: day('2026-10-31'),
      term: 'MONTHLY' as const,
    };
    expect(leaseStatusBadge(lease, now)).toEqual({ tone: 'success', label: 'Active' });
    expect(termProgress(lease, now, fmt)).toEqual({
      label: 'Month 1',
      detail: 'month to month',
      percent: null,
    });
    expect(termProgress(lease, day('2027-11-21'), fmt).label).toBe('Month 13');
    // Before it starts, and once it has ended, it still has no length of its own.
    expect(termProgress({ ...lease, status: 'DRAFT' }, now, fmt).detail).toBe('month to month');
    const ended = { ...lease, status: 'ENDED', moveOutDate: day('2027-03-15') };
    expect(termProgress(ended, day('2027-04-01'), fmt)).toMatchObject({
      label: 'Ended 2027-03-15',
      detail: 'month to month',
    });
  });
});

describe('where a lease stands in its term', () => {
  const now = new Date('2026-12-22T15:00:00Z');
  const lease = {
    startDate: day('2025-11-01'),
    endDate: day('2026-10-31'),
    term: 'FIXED' as const,
  };
  const label = (rest: Partial<Parameters<typeof termProgress>[0]> & { status: string }) =>
    termProgress({ ...lease, ...rest }, now, fmt).label;

  it('says that the term is over, not the lease, while nobody has ended it', () => {
    expect(label({ status: 'ACTIVE' })).toBe('Term ended 2026-10-31');
    expect(label({ status: 'ENDED' })).toBe('Ended 2026-10-31');
    expect(label({ status: 'TERMINATED', moveOutDate: day('2026-08-15') })).toBe(
      'Ended 2026-08-15',
    );
  });

  it('counts on where it goes on from month to month, until the next lease starts', () => {
    const going = { ...lease, status: 'ACTIVE', term: 'FIXED_THEN_MONTHLY' as const };
    expect(termProgress(going, now, fmt)).toEqual({
      label: 'Month 14',
      detail: 'month to month',
      percent: null,
    });
    expect(termProgress(going, now, fmt, day('2027-01-01')).label).toBe('Month 14');
    expect(termProgress(going, now, fmt, day('2026-12-01')).label).toBe('Term ended 2026-11-30');
    expect(termProgress(going, day('2026-10-31'), fmt)).toMatchObject({
      label: 'Month 12 of 12',
      detail: 'ends 2026-10-31',
    });
  });

  it('never says that a closed lease starts, or ended on a day still to come', () => {
    const next = { startDate: day('2027-01-01'), endDate: day('2027-12-31') };
    expect(label({ ...next, status: 'ACTIVE' })).toBe('Starts 2027-01-01');
    // Signed and then withdrawn: it keeps its dates, and the move-out is its first day.
    expect(label({ ...next, status: 'TERMINATED', moveOutDate: next.startDate })).toBe(
      'Never started',
    );
    expect(label({ ...next, status: 'TERMINATED', endDate: next.startDate })).toBe('Never started');
    expect(label({ status: 'ENDED', endDate: day('2027-03-31') })).toBe('Ended');
  });
});

describe('signature summary', () => {
  const banner = (summary: ReturnType<typeof signatureSummary>, status = 'ACTIVE') =>
    signatureBanner(summary, { status }, fmt);

  it('reports a stored signed lease with who signed it, and asks for nothing', () => {
    const s = signatureSummary({ ...base, agreement: agreement() });
    expect(s).toMatchObject({ kind: 'SIGNED', signedFileId: 'doc-archived', changed: false });
    expect(s.signers.map((x) => [x.name, x.role, x.signature, x.signedAt?.slice(0, 10)])).toEqual([
      ['Alex Rivera', 'Tenant', 'Alex Rivera', '2026-10-01'],
      // The owner signs for the landlord the lease names.
      ['Morgan Owner', 'Landlord, for Harbor Homes LLC', 'Morgan Owner', '2026-10-02'],
    ]);
    expect(banner(s)).toBeNull();
  });

  it('flags a signed PDF that could not be stored', () => {
    const failed = agreement({ archiveStatus: 'PDF_FAILED' });
    const s = signatureSummary({ ...base, agreement: failed });
    expect(s).toMatchObject({ kind: 'PDF_FAILED', badge: { label: 'Signed' }, signedFileId: null });
    expect(banner(s)).toMatchObject({
      title: 'Signed PDF unavailable',
      action: { label: 'Retry PDF', tab: 'agreement' },
    });
    const pending = agreement({ archiveStatus: 'PDF_PENDING', files: [] });
    expect(signatureSummary({ ...base, agreement: pending }).kind).toBe('PDF_PENDING');
  });

  it('counts who has signed while waiting', () => {
    const s = signatureSummary({ ...base, eSignStatus: 'PARTIALLY_SIGNED', agreement: waiting });
    expect(s).toMatchObject({ kind: 'OPEN', badge: { label: 'Awaiting signatures' } });
    expect(banner(s)).toMatchObject({ detail: '1 of 2 signed', mark: 'way' });
    // Nobody signs a lease that has ended.
    expect(banner(s, 'TERMINATED')).toBeNull();
  });

  it('says a lease changed after it was sent, and forgets who signed the old copy', () => {
    const s = signatureSummary({
      ...base,
      eSignStatus: 'NOT_SENT',
      agreement: agreement({ supersededAt: day('2026-10-03'), changed: true }),
    });
    expect(s).toMatchObject({ kind: 'NOT_SENT', changed: true, signers: [], signedFileId: null });
    expect(banner(s)).toMatchObject({
      title: 'Changed since it was sent',
      action: { label: 'Send again' },
    });
    const never = signatureSummary({ ...base, eSignStatus: 'NOT_SENT' });
    expect(banner(never)).toMatchObject({
      title: 'Not sent for signature',
      action: { label: 'Send for signature' },
    });
    // A draft is sent from the builder.
    expect(banner(never, 'DRAFT')).toBeNull();
  });

  it('says nothing of a change where the lease was only taken back', () => {
    const takenBack = { ...waiting, supersededAt: day('2026-10-03'), changed: false };
    const s = signatureSummary({ ...base, eSignStatus: 'NOT_SENT', agreement: takenBack });
    expect(s).toMatchObject({ kind: 'NOT_SENT', changed: false, signers: [] });
    expect(banner(s)).toMatchObject({ title: 'Not sent for signature' });
    // They signed on paper instead.
    const byHand = { ...base, eSignStatus: 'SIGNED_ELSEWHERE', agreement: takenBack };
    expect(signatureSummary(byHand)).toMatchObject({
      ...{ kind: 'ELSEWHERE', changed: false, badge: { label: 'Signed' } },
      signedOn: day('2025-11-18'),
    });
  });

  it('goes by the stored file for a lease marked signed with no signing record', () => {
    const withFile = signatureSummary({ ...base, leaseFileId: 'doc-1' });
    expect(withFile).toMatchObject({ kind: 'RECORDED', signedFileId: 'doc-1', signers: [] });
    expect(banner(withFile)).toBeNull();
    const without = signatureSummary(base);
    expect(without).toMatchObject({ kind: 'RECORDED', signedFileId: null });
    expect(banner(without)).toMatchObject({
      detail: 'Signed 2025-11-18 · PDF not stored',
      action: { label: 'Upload PDF', tab: 'documents' },
    });
  });
});

describe('the people of a lease', () => {
  const on = (name: string, change: { isPrimary?: boolean; joinedOn?: Date } = {}) => ({
    ...{ tenantId: name.toLowerCase(), isPrimary: false, joinedOn: null, ...change },
    tenant: { name, email: null },
  });
  const startDate = day('2025-12-01');
  const listed = (
    tenants: ReturnType<typeof on>[],
    formerTenants: (ReturnType<typeof on> & { leftOn: Date })[] = [],
  ) =>
    leasePeople({ startDate, tenants, formerTenants }, fmt).map(({ name, isPrimary, dates }) =>
      [`${name}${isPrimary ? '*' : ''}`, dates].filter(Boolean).join(' '),
    );

  it('are named with the primary tenant first, and whoever has left last', () => {
    const joinedOn = day('2026-02-01');
    const left = (name: string, leftOn: string, change: Parameters<typeof on>[1] = {}) => ({
      ...on(name, change),
      leftOn: day(leftOn),
    });
    const tenants = [on('Alex'), on('Casey', { isPrimary: true }), on('Robin', { joinedOn })];
    expect(listed(tenants)).toEqual(['Casey*', 'Alex', 'Robin Since 2026-02-01']);
    expect(
      listed(tenants, [
        left('Sam', '2026-01-31', { isPrimary: true }),
        left('Jo', '2026-03-31', { joinedOn }),
        // Back again.
        left('Robin', '2026-01-15'),
      ]),
    ).toEqual([
      ...['Casey*', 'Alex', 'Robin Since 2026-02-01'],
      ...['Jo Moved out 2026-03-31', 'Sam Moved out 2026-01-31'],
    ]);
  });

  it('are not told apart when there is only one', () => {
    expect(listed([on('Casey', { isPrimary: true })])).toEqual(['Casey']);
    // A day that is the first one, or was before it, says nothing.
    expect(listed([on('Alex', { joinedOn: startDate })])).toEqual(['Alex']);
    expect(listed([])).toEqual([]);
  });
});

describe('late line', () => {
  const r = (description: string, status: string, balanceCents = 100) => ({
    description,
    status,
    balanceCents,
  });
  it('names the oldest late charge and counts the rest', () => {
    expect(lateLine([r('November rent', 'SCHEDULED'), r('October rent', 'LATE')], 5)).toBe(
      'October rent is past the 5-day grace period',
    );
    expect(
      lateLine([r('October rent', 'LATE'), r('Late fee', 'LATE'), r('September rent', 'LATE')], 3),
    ).toBe('September rent and 2 more charges are past the 3-day grace period');
    expect(lateLine([r('October rent', 'DUE'), r('Paid', 'LATE', 0)], 5)).toBeNull();
  });
});

describe('lease documents', () => {
  it('groups files and keeps unsigned lease uploads out of Signed agreement', () => {
    const group = (kind: string, more = {}) => documentGroup({ kind, acts: FREE, ...more });
    expect(group('LEASE', { signed: true })).toBe('signed');
    expect(group('LEASE')).toBe('other');
    expect(group('ADDENDUM')).toBe('addendums');
    expect(group('ADDENDUM', { acts: { ...FREE, leave: 'back' } })).toBe('other');
    expect(group('INSPECTION')).toBe('inspections');
    expect(group('ID')).toBe('inspections');
    expect(isRestrictedKind('ID')).toBe(true);
    expect(isRestrictedKind('INSPECTION')).toBe(false);
  });

  it('formats file sizes', () => {
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(24_576)).toBe('24 KB');
    expect(formatFileSize(1_572_864)).toBe('1.5 MB');
    expect(formatFileSize(Number.NaN)).toBe('');
  });
});

describe('ledger summary band', () => {
  it('keeps balance, credit, late, open and pending separate', () => {
    const s = ledgerSummary({
      balanceCents: 260_000,
      rows: [
        { status: 'LATE', balanceCents: 185_000 },
        { status: 'PARTIAL', balanceCents: 75_000 },
        { status: 'SCHEDULED', balanceCents: 185_000 },
        { status: 'PAID', balanceCents: 0 },
      ],
      payments: [
        { status: 'PENDING', amountCents: 50_000 },
        { status: 'SUCCEEDED', amountCents: 185_000 },
      ],
    });
    expect(s).toEqual({
      balanceDueCents: 260_000,
      creditCents: 0,
      lateCount: 1,
      lateCents: 185_000,
      openCount: 1,
      openCents: 75_000,
      pendingCents: 50_000,
    });
    const credit = ledgerSummary({ balanceCents: -2_500, rows: [], payments: [] });
    expect([credit.balanceDueCents, credit.creditCents]).toEqual([0, 2_500]);
  });
});
