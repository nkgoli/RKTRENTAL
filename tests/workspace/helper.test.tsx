// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  usePathname: () => '/properties/p1',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

import { MemberContext } from '@/components/shell/member';
import { Workspace } from '@/components/workspace/Workspace';
import { WorkspaceMedia } from '@/components/workspace/WorkspaceMedia';
import { PropertyOverview, UnitOverview } from '@/components/workspace/WorkspaceOverview';
import type { Area, Member } from '@/lib/auth/areas';
import type { OverviewSignals, PropertyDetail, UnitDetail } from '@/lib/properties/data';
import type { PaymentsMonth } from '@/lib/workspace/timeline-data';

const helper = (...areas: Area[]): Member => ({ role: 'HELPER', areas });
const manager: Member = { role: 'MANAGER' };
const day = (text: string) => new Date(`${text}T00:00:00.000Z`);

const property = {
  id: 'p1',
  name: 'Maple Court',
  type: 'MULTI_UNIT',
  street: '214 Maple Ave',
  city: 'Austin',
  state: 'TX',
  postalCode: '78704',
  yearBuilt: 2000,
  archived: false,
  owner: { id: 'owner-1', name: 'Taylor Morgan' },
  units: [
    {
      id: 'u1',
      number: '4B',
      isImplicit: false,
      bedrooms: 2,
      bathrooms: 1.5,
      squareFeet: 900,
      listedRent: 2000,
      status: 'OCCUPIED',
      leaseId: 'lease-1',
      leaseStart: day('2026-01-01'),
      leaseEnd: day('2027-01-15'),
      rent: 1950,
      tenant: { id: 'tenant-1', name: 'Alex Rivera' },
    },
    {
      id: 'u2',
      number: '3A',
      isImplicit: false,
      bedrooms: null,
      bathrooms: null,
      squareFeet: null,
      listedRent: 1600,
      status: 'VACANT',
      leaseId: null,
      rent: null,
      tenant: null,
    },
  ],
  stats: {
    unitCount: 2,
    occupied: 1,
    occupancy: 50,
    monthlyRent: 1950,
    openRepairs: 2,
    expiringLeases: 1,
  },
  photos: [],
  files: [],
} as unknown as PropertyDetail;

const signals = {
  repairs: {
    open: 2,
    urgent: 1,
    first: { title: 'Kitchen sink leak', unitNumber: '4B', priority: 'URGENT' },
  },
  applicants: {
    u2: {
      count: 1,
      first: { name: 'Rohan Das', appliedAt: day('2026-12-11'), status: 'SCREENING' },
    },
  },
} as OverviewSignals;

const unit = {
  id: 'u1',
  number: '4B',
  isImplicit: false,
  bedrooms: 2,
  bathrooms: 1.5,
  squareFeet: 900,
  listedRent: 2000,
  marketRent: 2100,
  floor: 4,
  amenities: ['Balcony'],
  status: 'OCCUPIED',
  property: { id: 'p1', name: 'Maple Court', type: 'MULTI_UNIT', archived: false },
  currentLease: {
    id: 'lease-1',
    startDate: day('2026-01-01'),
    endDate: day('2027-01-15'),
    monthly: null,
    followed: false,
    monthlyRent: 1950,
    deposit: 1975,
    tenant: {
      id: 'tenant-1',
      name: 'Alex Rivera',
      email: 'alex@example.test',
      phone: '(512) 555-0148',
    },
  },
  leaseHistory: [],
  maintenance: [],
  openRepairs: 1,
  photos: [],
  files: [],
} as unknown as UnitDetail;

beforeEach(() => {
  vi.useFakeTimers({ now: day('2026-12-24'), toFake: ['Date'] });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const show = (who: Member, children: ReactNode) =>
  render(<MemberContext.Provider value={who}>{children}</MemberContext.Provider>);
/** The payments of this month, which are only loaded for whoever keeps the books. */
const payments: PaymentsMonth = {
  dueCents: 195_000,
  paidCents: 100_000,
  outstandingCents: 95_000,
  lateCount: 1,
  hasCharges: true,
  overdue: { amountCents: 95_000, leaseCount: 1 },
};
const words = () => document.body.textContent!;
const all = (selector: string) =>
  [...document.querySelectorAll(selector)].map((one) => one.textContent!.trim());
/** Where the links of the page lead, each once. */
const ways = () =>
  [
    ...new Set([...document.querySelectorAll('a')].map((link) => link.getAttribute('href')!)),
  ].sort();

const scope = {
  propertyId: 'p1',
  propertyName: 'Maple Court',
  propertyType: 'MULTI_UNIT',
  activeUnitCount: 2,
};

describe('a building, for a helper', () => {
  const overview = (who: Member) =>
    show(who, <PropertyOverview who={who} property={property} signals={signals} />);
  const columns = () => all('table[aria-label="Property units"] thead th');
  const facts = () => all('#property-facts dt');

  it('has its parts for those who work on them', () => {
    const tabs = (who: Member) => {
      cleanup();
      show(who, <Workspace scope={scope} />);
      expect(Boolean(screen.queryByRole('link', { name: 'Edit property' }))).toBe(who === manager);
      return all('nav[aria-label="Workspace sections"] a');
    };
    expect(tabs(manager)).toEqual([
      'Overview',
      'Applications',
      'Leases',
      'Payments',
      'Returns',
      'Repairs',
      'Media',
    ]);
    expect(tabs(helper('REPAIRS'))).toEqual(['Overview', 'Repairs', 'Media']);
    expect(tabs(helper('LEASING'))).toEqual(['Overview', 'Applications', 'Leases', 'Media']);
    expect(tabs(helper('MONEY'))).toEqual(['Overview', 'Payments', 'Returns', 'Media']);
  });

  it('can be written to by whoever writes to tenants, once several homes are lived in', () => {
    const write = (who: Member, ...statuses: string[]) => {
      cleanup();
      const units = statuses.map((status, index) => ({
        id: `u${index}`,
        number: `${index}`,
        isImplicit: false,
        status,
      }));
      show(who, <Workspace scope={scope} units={units} />);
      return screen.queryByRole('link', { name: 'Message everyone' })?.getAttribute('href');
    };
    expect(write(manager, 'OCCUPIED', 'VACANT', 'OCCUPIED')).toBe('/inbox?everyone=p1');
    expect(write(helper('LEASING'), 'OCCUPIED', 'OCCUPIED')).toBe('/inbox?everyone=p1');
    expect(write(helper('REPAIRS', 'MONEY'), 'OCCUPIED', 'OCCUPIED')).toBeUndefined();
    expect(write(manager, 'OCCUPIED', 'VACANT', 'TURNOVER')).toBeUndefined();
  });

  it('who does repairs, is who lives there and what is broken', () => {
    overview(helper('REPAIRS'));
    expect(columns()).toEqual(['Unit', 'Tenant', 'Status']);
    // Whose the building is, what it brings in and until when it is let is not theirs to know.
    expect(facts()).toEqual(['Year built']);
    expect(words()).not.toMatch(/\$|Taylor|owner-1|Jan 15|Rohan|applicant|expiring|Renewal/);
    expect(all('ul h4')).toEqual(['2 open repairs']);
    expect(screen.getByText('Occupancy').parentElement!.textContent).toContain('50%');
    expect(ways()).toEqual([
      '/properties/p1/maintenance',
      '/properties/p1?unit=u1',
      '/properties/p1?unit=u2',
    ]);
    expect(screen.queryByRole('button', { name: /archive|add unit/i })).toBeNull();
  });

  it('who finds tenants, is the leases, the asking rents and who applied', () => {
    overview(helper('LEASING'));
    expect(columns()).toEqual([
      'Unit',
      'Tenant',
      'Rent / month',
      'Lease term',
      'Time left',
      'Status',
    ]);
    expect(facts()).toEqual(['Year built', 'Owner', 'Rent roll']);
    expect(words()).toContain('Taylor Morgan');
    expect(all('ul h4')).toEqual(['1 lease expiring soon', 'Unit 3A · $1,600 asking']);
    expect(words()).not.toMatch(/repair|sink|Payments|overdue/i);
    expect(ways().filter((way) => /maintenance|payments|returns|notifications/.test(way))).toEqual(
      [],
    );
    expect(ways()).toContain('/tenants/tenant-1');
  });

  it('who keeps the books, is the rent', () => {
    show(
      helper('MONEY'),
      <PropertyOverview
        who={helper('MONEY')}
        property={property}
        signals={signals}
        payments={payments}
      />,
    );
    expect(columns()).toEqual(['Unit', 'Tenant', 'Rent / month', 'Status']);
    expect(facts()).toEqual(['Year built', 'Rent roll']);
    expect(words()).toContain('$950 overdue to date');
    expect(words()).not.toMatch(/Taylor|repair|sink|Rohan|applicant|expiring|Jan 15/i);
    expect(
      ways().filter((way) => /maintenance|leases|listing|tenants|applications/.test(way)),
    ).toEqual([]);
    expect(ways()).toContain('/properties/p1/returns');
  });

  it('without an owner, asks only a manager who that is', () => {
    const ownerless = { ...property, owner: null } as PropertyDetail;
    const row = () => all('#property-facts dd')[1];
    show(manager, <PropertyOverview who={manager} property={ownerless} />);
    expect(row()).not.toBe('—');
    expect(document.querySelector('#property-facts dd button')).toBeTruthy();
    cleanup();
    const leasing = helper('LEASING');
    show(leasing, <PropertyOverview who={leasing} property={ownerless} />);
    expect(row()).toBe('—');
    expect(document.querySelector('#property-facts dd button')).toBeNull();
  });
});

describe('a home’s own page, for a helper', () => {
  const overview = (who: Member, one: UnitDetail = unit) =>
    show(
      who,
      <UnitOverview who={who} unit={one} canDelete signals={signals} payments={payments} />,
    );
  const terms = () => all('#lease-terms dt');

  it('who does repairs, is who lives there and how to reach them, with nothing about the lease', () => {
    overview(helper('REPAIRS'));
    expect(screen.getByRole('heading', { name: 'Tenant' })).toBeTruthy();
    expect(terms()).toEqual(['Name', 'Phone', 'Email']);
    expect(words()).toContain('Open repairs');
    expect(words()).not.toMatch(/\$|Jan 15|2027|Lease terms|Asking/);
    expect(ways()).toEqual([
      '/properties/p1/maintenance?unit=u1',
      'mailto:alex@example.test',
      'tel:5125550148',
    ]);
    expect(screen.queryByRole('button', { name: /edit|delete/i })).toBeNull();
  });

  it('who finds tenants, is the lease', () => {
    overview(helper('LEASING'));
    expect(terms()).toEqual(['Tenant', 'Term', 'Rent', 'Deposit']);
    expect(words()).toContain('Lease ends');
    expect(words()).not.toMatch(/repair|sink|Payments/i);
    expect(ways().filter((way) => /maintenance|payments|notifications/.test(way))).toEqual([]);
  });

  it('who keeps the books, is what it rents for', () => {
    overview(helper('MONEY'));
    expect(terms()).toEqual(['Tenant', 'Rent', 'Deposit']);
    expect(words()).toContain('$1,975');
    expect(words()).not.toMatch(/repair|sink|2027|Lease ends/i);
    expect(ways().filter((way) => /maintenance|leases|tenants|listing/.test(way))).toEqual([]);
  });

  it('that is vacant, starts a lease only for those who find tenants', () => {
    const vacant = { ...unit, id: 'u2', status: 'VACANT', currentLease: null } as UnitDetail;
    const starts = (who: Member) => {
      cleanup();
      overview(who, vacant);
      return screen.queryAllByRole('link', { name: /create lease/i }).length > 0;
    };
    expect(starts(helper('LEASING'))).toBe(true);
    expect(starts(helper('REPAIRS', 'MONEY'))).toBe(false);
    expect(words()).toContain('No active lease on this unit.');
  });
});

describe('the photos of a home, for a helper', () => {
  const photo = {
    id: 'exterior',
    name: 'exterior.png',
    kind: 'PHOTO',
    mimeType: 'image/png',
    sizeBytes: 20,
    createdAt: day('2026-12-01'),
    isCover: true,
    caption: null,
  } as unknown as PropertyDetail['photos'][number];
  const target = { kind: 'unit' as const, id: 'u1' };

  it('are without its papers where those aren’t theirs', () => {
    render(<WorkspaceMedia target={target} photos={[photo]} files={null} arranges />);
    expect(screen.queryByText('Unit documents')).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove exterior.png' })).toBeTruthy();
    expect(screen.getByText('1 of 10 photos')).toBeTruthy();
  });

  it('are only to look at for whoever just keeps the books', () => {
    render(<WorkspaceMedia target={target} photos={[photo]} files={null} arranges={false} />);
    expect(screen.getByAltText('exterior.png')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /remove|cover/i })).toBeNull();
    expect(document.querySelector('input[type="file"]')).toBeNull();
  });
});
