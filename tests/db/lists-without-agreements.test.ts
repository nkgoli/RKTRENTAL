import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import DocumentsPage from '@/app/(manager)/documents/page';
import { leaseAgreements } from '@/components/lease-signing/LeaseAgreementList';
import { loadReminderChoices } from '@/components/notifications/server';
import type { AuthSession } from '@/lib/auth/session';
import { leasesDb } from '@/lib/leases/queries';
import { loadPaymentsOverview, loadPropertyLedger } from '@/lib/ledger';
import { payableLeases } from '@/lib/ledger/received';
import { propertiesDb } from '@/lib/properties/data';
import { loadTenantPayView } from '@/lib/tenant-pay';
import { loadTenantHome } from '@/lib/tenant-portal';
import { organizationTenants } from '@/lib/tenants/queries';
import { loadToday } from '@/lib/today/load';
import { loadPaymentsMonth, loadWorkspaceTimeline } from '@/lib/workspace/timeline-data';
import { createLandlord } from './landlord';

const { client, asked, manager } = await vi.hoisted(async () => {
  const { PrismaClient } = await import('@prisma/client');
  const { database } = await import('@/lib/db/connect');
  const client = new PrismaClient({
    adapter: database(),
    log: [{ emit: 'event', level: 'query' }],
  });
  const asked: string[] = [];
  client.$on('query', ({ query }) => asked.push(query));
  return { client, asked, manager: { organizationId: '' } };
});
vi.mock('@/lib/db/client', () => ({ db: client }));
vi.mock('@/lib/auth/access', () => ({
  requireArea: async () => ({ ...manager, role: 'MANAGER' }),
}));

const now = new Date('2026-12-24T15:00:00.000Z');

/** An agreement is far more than all the rest of its lease, and only the lease's own pages show it. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')(
  'pages with many leases (PostgreSQL)',
  () => {
    let propertyId = '';
    let unitId = '';
    let tenantId = '';
    beforeAll(async () => {
      const h = await createLandlord(client, now);
      const lease = await h.lease();
      await h.lease({ status: 'ENDED' });
      await h.pay(lease.id, '1850.00', '2026-12-02');
      await h.post();
      const property = await client.property.findFirstOrThrow({
        where: { organizationId: h.organizationId },
      });
      manager.organizationId = h.organizationId;
      ({ unitId, tenantId } = lease);
      propertyId = property.id;
      await client.document.create({
        data: {
          organizationId: h.organizationId,
          leaseId: lease.id,
          kind: 'LEASE',
          name: 'Lease.pdf',
          storageKey: `${h.organizationId}/lease.pdf`,
          mimeType: 'application/pdf',
          sizeBytes: 1,
        },
      });
    });
    afterAll(async () => {
      await client.organization.deleteMany({ where: { id: manager.organizationId } });
      await client.$disconnect();
    });

    const tenant = () =>
      ({ ...manager, role: 'TENANT', tenantId, subjectId: tenantId }) as AuthSession;
    const tenants = () => organizationTenants(manager.organizationId, client, now);
    const property = () => propertiesDb(manager.organizationId);

    it.each<[string, () => Promise<unknown>]>([
      ['Today and Homes', () => loadToday({ ...manager, role: 'MANAGER', subjectId: 'manager' })],
      ['Properties', () => property().listProperties()],
      ['Tenants', () => tenants().list({})],
      ['who is moving in', () => tenants().setupRows()],
      ['a tenant', () => tenants().detail(tenantId)],
      ['Leases', () => leasesDb(manager.organizationId, client, now).list({})],
      ['Payments', () => loadPaymentsOverview(manager.organizationId, '2026-12', now)],
      ['Record payment', () => payableLeases(manager.organizationId, {}, { now })],
      ['Documents', () => DocumentsPage({ searchParams: Promise.resolve({}) })],
      ['Reminders', () => loadReminderChoices(manager.organizationId, {})],
      ['a property', () => property().getProperty(propertyId)],
      ['its timeline', () => loadWorkspaceTimeline(manager.organizationId, { propertyId }, now)],
      ['its month', () => loadPaymentsMonth(manager.organizationId, { propertyId }, now)],
      ['its payments', () => loadPropertyLedger(manager.organizationId, { propertyId }, now)],
      ['a home', () => property().getUnit(propertyId, unitId)],
      ['the home page of a tenant', () => loadTenantHome(tenant(), now)],
      ['their payments', () => loadTenantPayView(manager.organizationId, tenantId, now)],
      ['their leases to sign', () => leaseAgreements(tenant())],
    ])('%s: no agreement is loaded', async (_, load) => {
      asked.length = 0;
      expect(await load()).toBeTruthy();
      // Queries are reported in the order in which they ran, but a little later.
      await client.$queryRaw`SELECT 'that was all'`;
      await vi.waitFor(() => expect(asked.at(-1)).toContain('that was all'));
      expect(asked.some((query) => query.includes('FROM "public"."Lease"'))).toBe(true);
      expect(
        asked.filter((query) => /"termsSnapshot"|"LeaseAgreement"\."snapshot"/.test(query)),
      ).toEqual([]);
    });
  },
);
