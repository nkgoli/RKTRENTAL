import { describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { emptyDraft } from '@/lib/lease-create/types';
import { createLeaseFromWizard, createRenewalFromWizard } from '@/lib/lease-create/service';
import { renewalDefaults } from '@/lib/lease-create/start';
import { MockEsignProvider, resetMockEsign } from '@/lib/esign/mock';
import { buildLeasePdf } from '@/lib/esign/pdf';
import { parseLeaseDate } from '@/lib/leases/core';

const day = (v: string) => parseLeaseDate(v)!;
const base = () =>
  emptyDraft({
    unitId: 'unit-1',
    tenantIds: ['tenant-1'],
    primaryTenantId: 'tenant-1',
    startDate: '2027-01-01',
    endDate: '2027-12-31',
    monthlyRent: '1600',
    deposit: '1600',
  });

type OnLease = { tenantId: string; isPrimary: boolean; joinedOn?: null };
function fakeDb() {
  const unit = { property: { state: 'TX' } };
  const leases: Array<Record<string, unknown> & { tenants: OnLease[]; formerTenants: never[] }> = [
    {
      id: 'lease-source',
      organizationId: 'org-1',
      unitId: 'unit-1',
      startDate: day('2026-01-01'),
      endDate: day('2026-11-30'),
      term: 'FIXED',
      status: 'ACTIVE',
      monthlyRent: '1850.00',
      deposit: '1850.00',
      lateFee: '75.00',
      graceDays: 5,
      tenants: [{ tenantId: 'tenant-1', isPrimary: true, joinedOn: null }],
      formerTenants: [],
      unit,
    },
  ];
  const charges: { leaseId: string; kind: string; amount: string; description: string }[] = [];
  const tx = {
    $executeRaw: async () => 0,
    charge: {
      findMany: async ({ where }: { where: { leaseId: string; description?: { in: string[] } } }) =>
        charges.filter(
          (c) =>
            c.leaseId === where.leaseId && (where.description?.in.includes(c.description) ?? true),
        ),
      createMany: async ({ data }: { data: (typeof charges)[number][] }) => {
        charges.push(...data);
        return { count: data.length };
      },
    },
    payment: { findMany: async () => [] },
    unit: {
      updateMany: async ({ where }: { where: { id: string } }) => ({
        count: where.id === 'unit-1' ? 1 : 0,
      }),
    },
    tenant: {
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.filter((id) => id.startsWith('tenant-')).map((id) => ({ id })),
    },
    lease: {
      findMany: async ({ where }: { where: { id?: { not: string }; startDate?: { lt: Date } } }) =>
        leases.filter(
          (l) =>
            l.status === 'ACTIVE' &&
            l.id !== where.id?.not &&
            (!where.startDate || (l.startDate as Date) < where.startDate.lt),
        ),
      findFirst: async ({ where }: { where: { id: string } }) =>
        leases.find((l) => l.id === where.id) ?? null,
      findUniqueOrThrow: async ({ where, select }: { where: { id: string }; select: object }) => {
        const row = leases.find((l) => l.id === where.id)!;
        return Object.fromEntries(Object.keys(select).map((key) => [key, row[key]]));
      },
      update: async ({ where, data }: { where: { id: string }; data: object }) =>
        Object.assign(leases.find((l) => l.id === where.id)!, data),
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = {
          ...data,
          id: `lease-${leases.length + 1}`,
          tenants: [] as OnLease[],
          formerTenants: [],
          unit,
        } as (typeof leases)[number];
        leases.push(row);
        return { id: row.id as string };
      },
    },
    leaseEvent: { createMany: async () => ({ count: 0 }) },
    leaseTenant: {
      createMany: async ({ data }: { data: (OnLease & { leaseId: string })[] }) => {
        for (const d of data) leases.find((l) => l.id === d.leaseId)?.tenants.push(d);
        return { count: data.length };
      },
    },
  };
  return {
    leases,
    charges,
    client: {
      $transaction: async (run: (c: unknown) => Promise<unknown>) => run(tx),
    } as unknown as PrismaClient,
  };
}

describe('wizard lease creation service', () => {
  it('creates a multi-tenant lease and rejects an overlapping active lease', async () => {
    const db = fakeDb();
    const draft = {
      ...base(),
      tenantIds: ['tenant-1', 'tenant-2'],
      startDate: '2027-01-01',
      endDate: '2027-12-31',
    };
    const { id } = await createLeaseFromWizard('org-1', draft, 'ACTIVE', db.client);
    expect(db.leases.find((l) => l.id === id)?.tenants).toMatchObject([
      { tenantId: 'tenant-1' },
      { tenantId: 'tenant-2' },
    ]);
    // Creating an active lease puts its security deposit in the ledger, once.
    expect(db.charges.map((c) => [c.kind, c.amount, c.description])).toEqual([
      ['DEPOSIT', '1600.00', `setup:deposit:${id}`],
    ]);
    await expect(createLeaseFromWizard('org-1', draft, 'ACTIVE', db.client)).rejects.toMatchObject({
      field: 'startDate',
    });
  });

  it('renews into the following term for the same unit and tenants', async () => {
    const db = fakeDb();
    const { id } = await createRenewalFromWizard(
      'org-1',
      'lease-source',
      renewalDefaults({
        endDate: day('2026-11-30'),
        term: 'FIXED',
        monthlyRent: '1900.00',
        deposit: '1850.00',
        lateFee: '75.00',
        graceDays: 5,
        unitId: 'unit-1',
        tenants: [{ tenantId: 'tenant-1', isPrimary: true }],
        termsSnapshot: null,
      }),
      'DRAFT',
      db.client,
    );
    const row = db.leases.find((l) => l.id === id)!;
    expect((row.startDate as Date).toISOString().slice(0, 10)).toBe('2026-12-01');
    expect(row.unitId).toBe('unit-1');
  });
});

describe('mock e-signature provider', () => {
  it('cannot send or complete signing outside the durable authenticated service', async () => {
    resetMockEsign();
    const provider = new MockEsignProvider();
    await expect(
      provider.sendForSignature({
        leaseId: 'lease-1',
        documentName: 'Signed lease agreement.pdf',
        signers: [{ name: 'Alex Rivera', email: 'alex@example.com' }],
        summaryLines: [],
      }),
    ).rejects.toThrow('persist');
    expect(await provider.getStatus('mock-lease-1')).toBeNull();
    await expect(provider.completeSigning('lease-1', day('2027-01-02'))).rejects.toThrow('retired');
    await expect(provider.handleCallback({ envelopeId: 'bogus', event: 'signed' })).rejects.toThrow(
      'retired',
    );
  });

  it('builds a signed PDF with the PDF header', () => {
    const pdf = buildLeasePdf(['Lease: lease-1', 'Signer: Alex Rivera - signed']);
    expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe('%PDF-');
    expect(new TextDecoder().decode(pdf)).toContain('Alex Rivera');
  });

  it('keeps long wording and paginates the signed PDF', () => {
    const wording = `Clause: ${'Every part of the agreed wording stays here. '.repeat(8)}Final agreed sentence.`;
    const pdf = new TextDecoder().decode(
      buildLeasePdf([wording, ...Array.from({ length: 45 }, (_, i) => `Clause ${i}`)]),
    );
    expect(pdf).toContain('Final agreed sentence.');
    expect(pdf).toContain('/Count 2');
    expect(pdf).toContain('RocketRental lease agreement - continued');
  });
});
