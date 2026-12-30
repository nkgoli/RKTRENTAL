import { randomUUID } from 'node:crypto';
import type { ReactNode } from 'react';
import { prerender } from 'react-dom/static';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const place = vi.hoisted(() => ({ session: {} as Record<string, unknown> }));
vi.mock('@/lib/auth/server-session', () => ({ getSession: async () => place.session }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ host: 'localhost' }) }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({}),
  useSearchParams: () => new URLSearchParams(),
}));
// The frame around the pages shows this.
vi.mock('@/components/shell/PageHeader', () => ({
  PageHeader: ({ meta }: { meta?: string }) => <p>{meta}</p>,
}));
// What these show is only there once they are opened, or once there is something to sign.
vi.mock('@/components/applications/ApplicationMenu', () => ({
  ApplicationMenu: ({ entry }: { entry: { appliedOn: string } }) => `Applied: ${entry.appliedOn}`,
}));
vi.mock('@/components/applications/AddReport', () => ({
  AddReport: ({ made }: { made: string }) => `Report date: ${made}`,
}));
vi.mock('@/components/lease-signing/SigningPage', () => ({
  SigningPage: ({ today }: { today: string }) => `House rules on ${today}`,
}));

import InvitationPage from '@/app/(manager)/applications/invitations/[id]/page';
import ApplicationsPage from '@/app/(manager)/applications/page';
import DocumentsPage from '@/app/(manager)/documents/page';
import LedgerPage from '@/app/(manager)/leases/[id]/ledger/page';
import LeasePage from '@/app/(manager)/leases/[id]/page';
import NewLeasePage from '@/app/(manager)/leases/new/page';
import MaintenancePage from '@/app/(manager)/maintenance/page';
import PropertyApplicationsPage from '@/app/(manager)/properties/[id]/applications/page';
import PropertyListingPage from '@/app/(manager)/properties/[id]/listing/page';
import PropertyMaintenancePage from '@/app/(manager)/properties/[id]/maintenance/page';
import PropertyMediaPage from '@/app/(manager)/properties/[id]/media/page';
import PropertyPage from '@/app/(manager)/properties/[id]/page';
import RentAnalysisPage from '@/app/(manager)/rent-analysis/page';
import TenantPage from '@/app/(manager)/tenants/[id]/page';
import SignLeasePage from '@/app/sign/leases/[id]/page';
import { db } from '@/lib/db/client';
import { d } from './landlord';
import { stayLandlord } from './stay-landlord';

/** Eight in the evening of December 29 in Chicago, where it is December 30 in UTC already. */
const evening = new Date('2026-12-30T02:00:00.000Z');
/** An hour before that. */
const lately = new Date('2026-12-30T01:00:00.000Z');

/** A landlord for whom everything there is happened in the last hour. */
async function office() {
  const h = await stayLandlord(db, evening);
  const { organizationId, jordan, alex } = h;
  const own = await h.lives([alex], '2026-01-01', { term: 'FIXED', createdAt: d('2025-12-01') });
  const { propertyId } = await db.unit.findUniqueOrThrow({ where: { id: own.unitId } });
  const kim = await h.resident('Kim Lee');
  const next = await h.lives([kim], '2026-12-30', {
    ...{ endDate: d('2027-11-30'), signedAt: lately, createdAt: d('2026-12-01') },
  });
  await db.maintenanceRequest.create({
    data: {
      ...{ organizationId, propertyId, unitId: next.unitId, tenantId: kim.id },
      ...{ title: 'Leak', createdAt: lately },
    },
  });
  const noted = (body: string, about: object) =>
    db.note.create({
      data: { organizationId, authorName: jordan.name, body, createdAt: lately, ...about },
    });
  await noted('The hall', { propertyId });
  await noted('The lease', { leaseId: own.id });
  const file = (name: string, data: object) =>
    db.document.create({
      data: {
        ...{ organizationId, name, storageKey: `${organizationId}/${name}`, sizeBytes: 1 },
        ...{ mimeType: 'application/pdf', kind: 'OTHER', createdAt: lately, ...data },
      },
    });
  await file('Lease.pdf', { leaseId: own.id, kind: 'LEASE' });
  await file('Kim.pdf', { leaseId: next.id });
  await file('Plan.pdf', { propertyId });
  await file('Hall.jpg', { propertyId, kind: 'PHOTO', mimeType: 'image/jpeg' });

  const vacant = await h.home();
  await db.unit.update({
    where: { id: vacant },
    data: {
      ...{ status: 'VACANT', marketRent: '1900', marketRentSetAt: lately },
      ...{ marketRentSetById: jordan.id, marketRentSetByName: jordan.name },
    },
  });
  const applicant = (applicantName: string, data: object) =>
    db.application.create({
      data: {
        ...{ organizationId, unitId: vacant, applicantName, appliedAt: d('2026-12-10') },
        ...{ applicantEmail: `${applicantName.slice(0, 3).toLowerCase()}@example.test`, ...data },
      },
    });
  await applicant('Mei Lin', {
    ...{ appliedAt: lately, status: 'REVIEW' },
    consents: { create: { provider: 'mock', consentedAt: lately, consentVersion: 'v1' } },
    reports: {
      create: {
        ...{ provider: 'outside', providerReference: randomUUID(), status: 'COMPLETED' },
        completedAt: lately,
      },
    },
  });
  const declined = await applicant('Tom Ashby', { status: 'DECLINED', decidedAt: lately });
  const withdrawn = await applicant('Ann Bo', { status: 'WITHDRAWN', decidedAt: lately });
  const invitation = (
    applicantEmail: string,
    data: { expiresAt: Date; submittedAt?: Date; createdAt?: Date },
  ) =>
    db.applicationInvitation.create({
      data: {
        ...{ organizationId, unitId: vacant, applicantName: 'Ben Ode', applicantEmail },
        ...{ tokenHash: randomUUID(), tokenCipher: 'x', requestKey: randomUUID() },
        ...{ createdBy: jordan.id, createdAt: d('2026-12-01'), ...data },
      },
    });
  // Good until eleven that evening. It is the last one that went out, so it is listed first.
  const open = await invitation('ben@example.test', {
    ...{ expiresAt: new Date('2026-12-30T05:00:00.000Z'), createdAt: d('2026-12-02') },
  });
  const over = await invitation('ode@example.test', { expiresAt: lately });
  const used = await invitation('bo@example.test', {
    ...{ expiresAt: d('2027-01-20'), submittedAt: lately },
  });

  const house = await db.property.create({
    data: {
      ...{ organizationId, name: 'Birch House', type: 'SINGLE_UNIT', street: '9 Birch Ln' },
      ...{ city: 'Austin', state: 'TX', postalCode: '78704' },
    },
  });
  const { id: houseId } = await db.unit.create({
    data: {
      ...{ organizationId, propertyId: house.id, number: '1', isImplicit: true },
      ...{ marketRent: '2400', marketRentSetAt: lately },
      ...{ marketRentSetById: jordan.id, marketRentSetByName: jordan.name },
    },
  });
  // The last day of its term. After that it goes on from month to month.
  const lastDay = await h.lives([await h.resident('Ida Moss')], '2025-12-30', {
    ...{ unitId: houseId, endDate: d('2026-12-29'), term: 'FIXED_THEN_MONTHLY' },
    createdAt: d('2025-12-01'),
  });

  const begun = await h.home();
  await db.unit.update({ where: { id: begun }, data: { status: 'VACANT' } });
  await db.lease.create({
    data: {
      ...{ organizationId, unitId: begun, status: 'DRAFT', updatedAt: lately },
      ...{ startDate: d('2027-01-15'), endDate: d('2028-01-14') },
      ...{ monthlyRent: '1500', deposit: '0', draft: { create: { data: {} } } },
    },
  });
  const ids = {
    ...{ property: propertyId, lease: own.id, vacant, kim: kim.id },
    ...{ house: house.id, lastDay: lastDay.id },
    ...{ declined: declined.id, withdrawn: withdrawn.id },
    ...{ open: open.id, over: over.id, used: used.id },
  };
  return { organizationId, jordan, ids };
}

/** What a page says about days around this one, and what its fields and hints do. */
const DAYS =
  /Dec (29|30)|2026-12-(29|30)|in \d day|tomorrow|ends today|(·|then) month to month|since/i;
async function dated(page: ReactNode) {
  const { prelude } = await prerender(<main>{page}</main>);
  const html = (await new Response(prelude).text()).replaceAll('<!-- -->', '');
  // Dates are kept together at the end of a line.
  const texts = [...html.matchAll(/>([^<>]+)(?=<)| (?:value|title)="([^"]+)"/g)].map(
    ([, text, field]) => (text ?? field).replaceAll('\u00a0', ' '),
  );
  // When a lease runs from and until is the same for everybody.
  return texts.filter((says) => !says.includes(' – ') && DAYS.test(says));
}

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('in the evening', () => {
  let h: Awaited<ReturnType<typeof office>>;
  beforeAll(async () => {
    vi.useFakeTimers({ now: evening, toFake: ['Date'] });
    h = await office();
  });
  afterAll(async () => {
    vi.useRealTimers();
    await db.organization.delete({ where: { id: h.organizationId } });
    await db.$disconnect();
  });

  type Id = keyof Awaited<ReturnType<typeof office>>['ids'];
  /** The page of one of them, opened with these in its address. */
  const at = (id?: Id, search: Record<string, Id> = {}) => ({
    params: Promise.resolve({ id: id ? h.ids[id] : '' }),
    searchParams: Promise.resolve(
      Object.fromEntries(Object.entries(search).map(([name, id]) => [name, h.ids[id]])),
    ),
  });
  const marketRent = 'Market rent set by Jordan Mills on Dec 29, 2026.';
  const invitations = ['link valid until Dec 29', 'expired Dec 29'];
  /** A line for each home, the first with a lease that ends on the 31st, the second from the 30th. */
  const timeline = (day: string, ends: string) => {
    const on = `As of ${day}, 2026`;
    return [on, ends, on, 'Dec 30, 2026', on, on];
  };

  it.each<[string, () => Promise<ReactNode>, here: string[], utc?: string[]]>([
    [
      'Applications',
      () => ApplicationsPage(at()),
      [
        ...['Dec 29', 'Applied: 2026-12-29', 'Applied Dec 29, 2026', 'Dec 29, 2026'],
        ...['Report date: 2026-12-29', 'Dec 29, 2026 · v1', ...invitations],
      ],
    ],
    [
      'somebody told no',
      () => ApplicationsPage(at(undefined, { applicant: 'declined' })),
      ['Dec 29', 'Declined Dec 29, 2026', ...invitations],
    ],
    [
      'somebody who withdrew',
      () => ApplicationsPage(at(undefined, { applicant: 'withdrawn' })),
      ['Dec 29', 'Withdrawn Dec 29, 2026', ...invitations],
    ],
    ['an invitation', () => InvitationPage(at('open')), ['Link expires Dec 29, 2026']],
    ['one that is over', () => InvitationPage(at('over')), ['Link expired Dec 29, 2026']],
    ['one that was used', () => InvitationPage(at('used')), ['Submitted Dec 29, 2026']],
    [
      'Files',
      () => DocumentsPage(at()),
      ['Dec 29, 2026', 'Dec 29, 2026', 'Dec 29, 2026 · 1 B', 'Dec 29, 2026', 'Dec 29, 2026'],
    ],
    ['Repairs', () => MaintenancePage(at()), ['Dec 29']],
    [
      'a tenant who moves in on the 30th',
      () => TenantPage(at('kim')),
      // Their file, a field that the browser puts right, a repair, and what happened, latest first.
      [
        ...['Tenant since Dec 30, 2026', 'Dec 29, 2026', 'Moved in Dec 30, 2026', '2026-12-30'],
        ...['Dec 29, 2026', 'Dec 30, 2026', 'Dec 29, 2026'],
      ],
      [
        ...['Tenant since Dec 30, 2026', 'Dec 30, 2026', 'Moved in Dec 30, 2026', '2026-12-30'],
        ...['Dec 30, 2026', 'Dec 30, 2026', 'Dec 30, 2026'],
      ],
    ],
    [
      'a lease',
      () => LeasePage(at('lease')),
      ['Active · ends in 2 days', 'Dec 29, 2026', 'Dec 29, 2026'],
      ['Active · ends in 1 day', 'Dec 30, 2026', 'Dec 30, 2026'],
    ],
    [
      'its ledger, whose own day is the one in UTC',
      () => LedgerPage(at('lease')),
      ['Active · ends in 2 days', 'As of Dec 30, 2026'],
      ['Active · ends in 1 day', 'As of Dec 30, 2026'],
    ],
    [
      'a lease on its last day',
      () => LeasePage(at('lastDay')),
      ['Active · ends today', ' · ends Dec 29, 2026', 'Then month to month'],
      [
        'Ida Moss · Month to month since Dec 30, 2026 · $1,850/mo',
        ...[' · month to month', 'Month to month since Dec 30, 2026'],
      ],
    ],
    [
      'the ledger of that one',
      () => LedgerPage(at('lastDay')),
      ['Active · ends today', 'As of Dec 30, 2026'],
      [
        'Signed lease · Month to month · 5-day grace period',
        ...['Since Dec 2025 · active', 'As of Dec 30, 2026'],
      ],
    ],
    ['its signing page', () => SignLeasePage(at('lease')), ['House rules on 2026-12-29']],
    ['the homes to write a lease for', () => NewLeasePage(at()), ['Draft saved Dec 29']],
    ['a new lease', () => NewLeasePage(at(undefined, { unit: 'vacant' })), ['2026-12-29']],
    [
      'Rent analysis',
      () => RentAnalysisPage(at(undefined, { property: 'property', unit: 'vacant' })),
      [marketRent],
    ],
    [
      'a property',
      () => PropertyPage(at('property')),
      [...timeline('Dec 29', 'Ends in 2 days'), 'Dec 29, 2026'],
      [...timeline('Dec 30', 'Ends tomorrow'), 'Dec 30, 2026'],
    ],
    ['its files', () => PropertyMediaPage(at('property')), ['Other · Dec 29, 2026 · 1 B']],
    ['its rents', () => PropertyListingPage(at('property', { unit: 'vacant' })), [marketRent]],
    ['the rent of a house', () => PropertyListingPage(at('house')), [marketRent]],
    [
      'its applications',
      () => PropertyApplicationsPage(at('property')),
      [...invitations, 'Applied Dec 29, 2026', 'mei@example.test · applied Dec 29, 2026'],
    ],
    ['its repairs', () => PropertyMaintenancePage(at('property')), ['Dec 29, 2026']],
  ])('%s: the day it is for whoever reads it', async (_, page, here, utc) => {
    const { organizationId, jordan } = h;
    const seen = async (zone?: string) => {
      place.session = {
        ...{ organizationId, role: 'MANAGER', subjectId: jordan.id, name: jordan.name },
        ...{ email: jordan.email, zone },
      };
      return dated(await page());
    };
    expect(await seen('America/Chicago')).toEqual(here);
    expect(await seen()).toEqual(utc ?? here.map((says) => says.replace(/(?<=Dec |12-)29/, '30')));
  });
});
