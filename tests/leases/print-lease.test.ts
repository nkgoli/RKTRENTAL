import { PDFDocument } from 'pdf-lib';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
  lease: null as Record<string, unknown> | null,
  sent: null as Record<string, unknown> | null,
  written: null as Record<string, unknown> | null,
  open: null as Record<string, unknown> | null,
  asked: vi.fn(),
}));
vi.mock('@/lib/auth/access', () => ({
  requireArea: async (...areas: string[]) => {
    fixture.asked(...areas);
    return { organizationId: 'org-1' };
  },
}));
vi.mock('@/lib/db/client', () => ({
  db: {
    leaseAgreement: { findFirst: async () => fixture.sent },
    leaseDraft: { findUnique: async () => fixture.written && { data: fixture.written } },
    leaseTemplate: { findFirst: async () => null },
  },
}));
vi.mock('@/lib/esign/service', () => ({ sentCopyMatches: async () => true }));
vi.mock('@/lib/lease-create/drafts', () => ({ loadLeaseDraft: async () => fixture.open }));
vi.mock('@/lib/leases/queries', () => ({
  leasesDb: (organizationId: string) => ({
    detail: async (id: string) =>
      organizationId === 'org-1' && fixture.lease?.id === id ? fixture.lease : null,
  }),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not found');
  },
}));

import { GET } from '@/app/(manager)/leases/[id]/print/route';
import { leaseDraft, tenant, withTenant } from '../lease-editor/fixture';
import { printedLines, printedText } from '../support/pdf';

const day = (date: string) => new Date(`${date}T00:00:00Z`);
const BLANK = '_'.repeat(18);

const print = (id = 'lease-1') =>
  GET(new Request(`https://app.example/leases/${id}/print`), {
    params: Promise.resolve({ id }),
  });
async function printed(id?: string) {
  const answer = await print(id);
  const pdf = await PDFDocument.load(await answer.arrayBuffer());
  const lines = printedLines(pdf);
  const from = lines.findIndex(({ text }) => text === 'Signatures');
  return {
    answer,
    pdf,
    text: printedText(pdf),
    /** What stands under the heading, without the foot of the page. */
    signatures: lines.slice(from + 1).filter(({ y }) => y !== 36),
  };
}

beforeEach(() => {
  fixture.asked.mockClear();
  Object.assign(fixture, { sent: null, written: null, open: null });
  fixture.lease = {
    id: 'lease-1',
    organizationId: 'org-1',
    status: 'DRAFT',
    eSignStatus: 'NOT_SENT',
    unit: {
      number: '2',
      isImplicit: false,
      property: {
        name: 'Synthetic Court',
        street: '1 Synthetic Court',
        city: 'Austin',
        state: 'TX',
        postalCode: '78701',
      },
    },
    startDate: day('2035-01-01'),
    endDate: day('2035-12-31'),
    monthlyRent: '1600',
    deposit: '1600',
    lateFee: '0',
    moveInFee: '0',
    petDeposit: '0',
    graceDays: 0,
    rentDueDay: 1,
    templateId: null,
    termsSnapshot: null,
    tenants: [{ isPrimary: true, tenant: { id: tenant.id, name: tenant.name } }],
    documents: [],
  };
});

describe('a lease to sign by hand', () => {
  it('is the draft as it stands, with a line for everyone who signs', async () => {
    fixture.open = { draft: leaseDraft(withTenant) };
    const { answer, pdf, text, signatures } = await printed();
    expect(fixture.asked).toHaveBeenCalledWith('LEASING');
    expect(answer.headers.get('content-type')).toBe('application/pdf');
    expect(answer.headers.get('content-disposition')).toBe(
      "inline; filename*=UTF-8''Lease%20Synthetic%20Tenant.pdf",
    );
    expect(answer.headers.get('cache-control')).toContain('no-store');
    expect(pdf.getTitle()).toBe('Residential lease, 1 Synthetic Court, Unit 2, Austin, TX 78701');
    expect(text).toContain('Rent is $1,600.00 per month.');
    expect(text).not.toMatch(/\{\{|_{4}/);
    // Two people beside each other, each with a line for the day.
    expect(signatures.map((line) => line.text)).toEqual([
      'Date',
      'Synthetic Tenant',
      'Tenant',
      'Date',
      'Synthetic Rentals',
      'Landlord',
    ]);
    const [firstDate, first, , secondDate, second] = signatures;
    expect(first.y).toBe(second.y);
    expect(second.x).toBeGreaterThan(firstDate.x);
    expect(secondDate.x).toBeGreaterThan(second.x);
  });

  it('has room for what is still missing', async () => {
    const notices = { section: 'CLAUSE', title: 'Notices', included: true } as const;
    fixture.open = {
      draft: leaseDraft({
        ...{ tenantNames: '', lessorName: '', lessorEmail: '', monthlyRent: '' },
        termOverrides: { notices: { ...notices, body: 'Write to {{landlord_email}}.' } },
      }),
    };
    Object.assign(fixture.lease!, { tenants: [] });
    const { answer, text, signatures } = await printed();
    expect(text).toContain(`Write to ${BLANK}.`);
    expect(text).toContain(`Rent is ${BLANK} per month.`);
    expect(text).not.toContain('{{');
    // Nobody is on it yet, so there is a line without a name.
    expect(signatures.map((line) => line.text)).toEqual([
      ...['Date', 'Tenant'],
      ...['Date', 'Landlord', 'Landlord'],
    ]);
    expect(answer.headers.get('content-disposition')).toBe("inline; filename*=UTF-8''Lease.pdf");
  });

  it('is the copy that was sent, for the people it was sent to', async () => {
    fixture.lease!.status = 'ACTIVE';
    fixture.sent = {
      supersededAt: null,
      signedAt: null,
      snapshot: {
        wizard: leaseDraft({ ...withTenant, lessorName: 'Harbor Homes LLC' }),
        termsSnapshot: {
          items: [{ id: 'use', section: 'CLAUSE', title: 'Use', body: 'Only as a home.' }],
        },
      },
      parties: ['Tess Tenant', 'Rob Roommate', 'Morgan Owner'].map((expectedName, index) => ({
        id: `party-${index}`,
        role: index === 2 ? 'OWNER' : 'TENANT',
        expectedName,
      })),
      files: [],
    };
    const { text, signatures } = await printed();
    expect(text).toContain('Only as a home.');
    expect(signatures.map((line) => line.text)).toEqual([
      ...['Date', 'Tess Tenant', 'Tenant', 'Date', 'Rob Roommate', 'Tenant'],
      ...['Date', 'Morgan Owner', 'Landlord, for Harbor Homes LLC'],
    ]);
  });

  it('is the lease that was started without sending it', async () => {
    fixture.lease!.status = 'ACTIVE';
    fixture.written = { draft: leaseDraft(withTenant) };
    fixture.lease!.termsSnapshot = {
      items: [{ id: 'use', section: 'CLAUSE', title: 'Use', body: 'Only as a home.' }],
    };
    const { text, signatures } = await printed();
    expect(text).toContain('Only as a home.');
    expect(signatures.map((line) => line.text)).toContain('Synthetic Tenant');
  });

  it('names what is signed with it, and nothing that was left out', async () => {
    const paper = (name: string, kind: string, leftOutAt: Date | null = null) => ({
      ...{ id: name, name, kind, leftOutAt, mimeType: 'application/pdf' },
    });
    fixture.lease!.documents = [
      paper('Pets.pdf', 'ADDENDUM'),
      paper('Pool.pdf', 'ADDENDUM', day('2034-12-01')),
      paper('Lead paint.pdf', 'DISCLOSURE'),
    ];
    const names = (text: string) => text.match(/\b(Pets|Pool|Lead paint)\.pdf/g);
    fixture.open = { draft: leaseDraft(withTenant) };
    expect(names((await printed()).text)).toEqual(['Pets.pdf']);

    // The same once it was started without sending it.
    fixture.open = null;
    fixture.lease!.status = 'ACTIVE';
    fixture.written = { draft: leaseDraft(withTenant) };
    fixture.lease!.termsSnapshot = {
      items: [{ id: 'use', section: 'CLAUSE', title: 'Use', body: 'Only as a home.' }],
    };
    expect(names((await printed()).text)).toEqual(['Pets.pdf']);
  });

  it('is not there without its wording, or for anybody else', async () => {
    fixture.lease!.status = 'ACTIVE';
    // A lease that was only uploaded: the app doesn't know what it says.
    await expect(print()).rejects.toThrow('not found');
    await expect(print('lease-of-somebody-else')).rejects.toThrow('not found');
  });
});
