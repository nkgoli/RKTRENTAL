import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { Workspace } from '@/components/workspace/Workspace';
import { ReturnsWorkspace } from '@/components/workspace/ReturnsWorkspace';
import { computeScopedReturns } from '@/lib/metrics/scoped';
import { resolvePeriod } from '@/lib/returns/period';
import { twelveFrom, type Ahead } from '@/lib/returns/year';
import { standingOf } from '@/lib/worth/core';
import type { PropertyDetail, UnitDetail } from '@/lib/properties/data';

vi.mock('@/app/(manager)/properties/_components/ManagedUploads', () => ({
  FilesUploader: () => <button type="button">Upload files</button>,
}));
vi.mock('@/app/(manager)/properties/home-actions', () => ({}));
vi.mock('@/app/(manager)/returns/actions', () => ({}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/unscoped',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ refresh: () => undefined, push: () => undefined }),
}));

import { PropertyOverview, UnitOverview, propertyNextSteps, unitNextSteps } from '@/components/workspace/WorkspaceOverview';
import { wordsOf } from '../support/line';

const manager = { role: 'MANAGER' };
const period = resolvePeriod('12M', new Date('2026-10-15T00:00:00.000Z'));
const metrics = computeScopedReturns({
  property: { purchasePriceCents: 30_000_000, downPaymentCents: 6_000_000, loans: { '2026-10': 900_000 }, first: '2024-03' },
  units: [{ id: 'unit-1', number: '4B', status: 'OCCUPIED', monthlyRentCents: 200_000, listedRentCents: 210_000 }],
  payments: [{ unitId: 'unit-1', amountCents: 1_800_000, paidAt: new Date('2026-10-01T00:00:00.000Z') }],
  expenses: [{ category: 'TAX', label: 'Property taxes', amountCents: 300_000, occurredOn: new Date('2026-10-01T00:00:00.000Z') }],
  period,
  unitId: 'unit-1',
});

/** Nothing was entered, and it can be for the property or for its home. */
const costs = {
  worth: { values: [], purchase: {}, standing: standingOf(null, 0) },
  mortgages: [],
  properties: [{ id: 'property-1', name: 'Maple Court', homes: [{ id: 'unit-1', name: 'Unit 4B' }] }],
  entries: { kind: 'cost' as const, entries: [], repeating: [], total: 0, page: 1, size: 10, long: false, category: null, search: '', asked: {}, from: '2025-11-01', before: null },
};

const property = {
  id: 'property-1', name: 'Maple Court', type: 'MULTI_UNIT', street: '214 Maple Ave', city: 'Austin', state: 'TX', postalCode: '78704', yearBuilt: 2000,
  archived: false, owner: { id: 'owner-1', name: 'Taylor Morgan' },
  units: [{ id: 'unit-1', number: '4B', isImplicit: false, bedrooms: 2, bathrooms: 1.5, squareFeet: 900, listedRent: 2000, status: 'OCCUPIED', leaseId: 'lease-1', rent: 2000, tenant: { id: 'tenant-1', name: 'Alex Rivera' } }],
  stats: { unitCount: 1, occupied: 1, occupancy: 100, monthlyRent: 2000, openRepairs: 0, expiringLeases: 0 },
  photos: [], files: [],
} as unknown as PropertyDetail;

const unit = {
  id: 'unit-1', number: '4B', isImplicit: false, bedrooms: 2, bathrooms: 1.5, squareFeet: 900, listedRent: 2000, marketRent: 2100, floor: 4, amenities: ['Balcony'], status: 'VACANT',
  facts: { number: '4B', bedrooms: 2, bathrooms: 1.5, squareFeet: 900, floor: 4, listedRent: 2000, marketRent: 2100, amenities: ['Dishwasher'], hasBalconyPatio: true, status: 'VACANT' },
  property: { id: 'property-1', name: 'Maple Court', type: 'MULTI_UNIT', archived: false },
  currentLease: null, leaseHistory: [], maintenance: [], openRepairs: 0, photos: [], files: [],
} as unknown as UnitDetail;

describe('property and unit workspace render', () => {
  it('renders the shared property header and tab destinations', () => {
    const html = renderToStaticMarkup(<Workspace
      scope={{ propertyId: 'property-1', propertyName: 'Maple Court', propertyType: 'MULTI_UNIT', activeUnitCount: 4, propertyAddress: '214 Maple Ave, Austin, TX' }}
      activeTab="listing"
    />);

    expect(html).toContain('<h1>Maple Court</h1>');
    expect(html).toContain('Edit property');
    expect(html).toContain('href="/properties/property-1/media"');
    expect(html).toContain('>Returns<');
    expect(html).not.toContain('Property workspace');
    expect(html).toContain('214 Maple Ave, Austin, TX');
    expect(html).toContain('aria-current="page"');
    expect(html).not.toContain('href="/properties/property-1/listing"');
    expect(html).toContain('href="/properties/property-1/payments"');
    expect(html).toContain('href="/properties/property-1/returns"');
    expect(html).toContain('Applications');
  });

  it('offers a unit switcher on multi-unit properties only', () => {
    const units = [
      { id: 'unit-1', number: '4B', isImplicit: false, status: 'OCCUPIED' },
      { id: 'unit-2', number: '5A', isImplicit: false, status: 'VACANT' },
    ];
    const multi = renderToStaticMarkup(<Workspace
      scope={{ propertyId: 'property-1', propertyName: 'Maple Court', propertyType: 'MULTI_UNIT', activeUnitCount: 2 }}
      units={units}
    />);
    expect(multi).toContain('aria-label="Switch unit"');
    expect(multi).toContain('Unit 5A');
    const single = renderToStaticMarkup(<Workspace
      scope={{ propertyId: 'property-2', propertyName: '18 Elm Street', propertyType: 'SINGLE_UNIT', activeUnitCount: 1 }}
      units={[{ id: 'home', number: 'Home', isImplicit: true, status: 'OCCUPIED' }]}
    />);
    expect(single).not.toContain('Switch unit');
  });

  it('renders unit-specific scope and the returns chart and KPIs', () => {
    const header = renderToStaticMarkup(<Workspace
      scope={{ propertyId: 'property-1', propertyName: 'Maple Court', propertyType: 'MULTI_UNIT', activeUnitCount: 4, unitId: 'unit-1', unitNumber: '4B', unitStatus: 'OCCUPIED' }}
      activeTab="returns"
    />);
    const returns = renderToStaticMarkup(<ReturnsWorkspace returns={metrics} propertyId="property-1" propertyName="Maple Court" {...costs} />);
    const html = `${header}${returns}`;

    expect(wordsOf(html)).toContain('Maple Court · Unit 4B');
    expect(html).toContain('Net operating income');
    expect(html).toContain('Cash flow');
    expect(html).not.toContain('Collected vs due');
    expect(html).toContain(`role="img" aria-label="Unit 4B: ${period.label}"`);
    expect(html).toContain('<strong>Oct ’26</strong>');
    expect(html).toContain(`aria-label="Unit 4B: ${period.label} amounts" tabindex="0"`);
    expect(html).toContain('<summary>View exact amounts</summary>');
    expect(html).toContain('Income, expenses and NOI · USD');
    expect(html).toContain('<span>Income</span><b>$18,000.00</b>');
    expect(html).toContain('<span>Expenses</span><b>$3,000.00</b>');
    expect(html).toContain('<th scope="row">Oct ’26</th><td class="num">$18,000.00</td><td class="num">$3,000.00</td><td class="num">$15,000.00</td>');
    expect(html).toContain('Income statement');
    // What the whole property spent is no expense of this home alone.
    expect(html).toContain('<dt>Shared costs</dt><dd>−$3,000</dd>');
    expect(html).toContain('No expenses this period.');
    expect(html).toContain('Add expense');
  });

  it('says when the cap rate is worked out for a year, and asks for a price only without one', () => {
    const cap = (property: { purchasePriceCents: number | null; first?: string; ahead?: Ahead }) => {
      const returns = computeScopedReturns({
        property: { loans: undefined, first: undefined, ...property },
        units: [{ id: 'unit-1', number: '4B', status: 'OCCUPIED', monthlyRentCents: 200_000, listedRentCents: null }],
        payments: property.first ? [{ unitId: 'unit-1', amountCents: 200_000, paidAt: new Date('2026-10-01T00:00:00.000Z') }] : [],
        expenses: [],
        period,
      });
      const html = renderToStaticMarkup(<ReturnsWorkspace returns={returns} propertyId="property-1" propertyName="Maple Court" {...costs} />);
      return /Cap rate.*?(—|≈?-?[\d.]+%)(.*?)<\/div>/.exec(html)!.slice(1).map((part) => part.replace(/<[^>]+>/g, ''));
    };
    expect(cap({ purchasePriceCents: 30_000_000, first: '2024-03' })).toEqual(['0.7%', '']);
    expect(cap({ purchasePriceCents: 30_000_000, first: '2026-10' })).toEqual(['8.0%', 'Per year']);
    // $2,000 a month and taxes of $3,000 a year.
    const rent = Object.fromEntries(twelveFrom('2026-10').map((month) => [month, 200_000]));
    const ahead = { month: '2026-10', rent, loans: {}, costs: { TAXES: 300_000 } };
    expect(cap({ purchasePriceCents: 30_000_000, first: '2026-10', ahead })).toEqual(['≈7.0%', '12 months, estimated']);
    expect(cap({ purchasePriceCents: 30_000_000 })).toEqual(['—', '']);
    expect(cap({ purchasePriceCents: null, first: '2024-03' })).toEqual(['—', 'Add property value']);
  });

  it('renders the property overview grid from its supplied record', () => {
    const html = renderToStaticMarkup(<PropertyOverview who={manager} property={property} />);

    expect(html).toContain('Property details');
    // The workspace header owns the address and type; the details card does not repeat them.
    expect(html).not.toContain('<dt>Address</dt>');
    expect(html).not.toContain('<dt>Type</dt>');
    // Nothing is open on this property, so there is no Next steps card to show.
    expect(html).not.toContain('Next steps');
    expect(html).not.toContain('Photos &amp; documents');
    expect(html).not.toContain('Property documents');
    expect(html).not.toContain('Lease timeline');
    expect(html).not.toContain('Returns at a glance');
    expect(html).not.toContain('Payments by the numbers');
    expect(html).toContain('Property units');
    expect(html).toContain('Alex Rivera');
    expect(html).toContain('<h3>Units</h3>');
    expect(html).not.toContain(' UTC');
    expect(html).toContain('Payments this month');
    expect(html).toContain('Occupancy');
    expect(wordsOf(html)).toContain('1 of 1 unit · fully occupied');
    expect(html).toContain('Rent roll');
    expect(html).not.toContain('All caught up');
    expect(html).toContain('Archive property</button>');
    expect(html).toContain('Delete property</button>');
    expect(html).not.toContain('Asks for confirmation first');
  });

  it('has the notes below what a building and a home are', () => {
    const notes = <section>Its notes</section>;
    /** The cards in the middle of the page, from the top. */
    const order = (page: ReactElement) =>
      renderToStaticMarkup(page).match(/<h3>Units<|<h3>Unit facts<|Its notes/g);
    const building = <PropertyOverview who={manager} property={property} notes={notes} />;
    expect(order(building)).toEqual(['<h3>Units<', 'Its notes']);
    const home = <UnitOverview who={manager} unit={unit} notes={notes} />;
    expect(order(home)).toEqual(['<h3>Unit facts<', 'Its notes']);
    const units = [{ ...property.units[0], isImplicit: true, facts: unit.facts }];
    const house = { ...property, type: 'SINGLE_UNIT', units } as PropertyDetail;
    expect(order(<PropertyOverview who={manager} property={house} notes={notes} />)).toEqual([
      ...['<h3>Unit facts<', 'Its notes'],
    ]);
  });

  it('derives next steps from live repairs, expiring leases and vacancies', () => {
    const live = {
      ...property,
      units: [
        { ...property.units[0], leaseEnd: new Date('2026-11-30T00:00:00.000Z') },
        { id: 'unit-2', number: '3A', isImplicit: false, bedrooms: 1, bathrooms: 1, squareFeet: 600, listedRent: 1600, status: 'VACANT', leaseId: null, rent: null, tenant: null },
      ],
      stats: { ...property.stats, openRepairs: 2, expiringLeases: 1 },
    } as unknown as PropertyDetail;
    const steps = propertyNextSteps(manager, live, new Date('2026-10-22T00:00:00.000Z'), {
      repairs: { open: 2, urgent: 1, first: { title: 'Kitchen sink leak', place: 'Unit 4B', priority: 'URGENT' } },
      applicants: { 'unit-2': { count: 1, first: { name: 'Rohan Das', appliedAt: new Date('2026-10-11T00:00:00.000Z'), status: 'SCREENING' } } },
    });
    expect(steps.map((step) => [step.eyebrow, step.heading, step.detail])).toEqual([
      ['Repairs', '2 open repairs', '1 urgent · Kitchen sink leak, Unit 4B'],
      ['Renewals', '1 lease expiring soon', 'Alex Rivera, Unit 4B · Nov 30'],
      ['Vacancy', 'Unit 3A · $1,600 asking', '1 applicant · in screening'],
    ]);
    expect(steps[2].href).toBe('/properties/property-1/applications?unit=unit-2');
    const soon = new Date(Date.now() + 20 * 86_400_000);
    const html = renderToStaticMarkup(<PropertyOverview who={manager} property={{ ...live, units: [{ ...live.units[0], leaseEnd: soon }, live.units[1]] }} />);
    expect(html).toContain('Renewal due');
    expect(html).toContain('$1,600 asking');
  });

  it('says on which day somebody applied, where it is read', () => {
    const appliedAt = new Date('2026-12-30T01:00:00.000Z');
    const signals = {
      repairs: { open: 0, urgent: 0, first: null },
      applicants: { 'unit-1': { count: 1, first: { name: 'Rohan Das', appliedAt, status: 'SCREENING' as const } } },
    };
    const said = (zone?: string) =>
      unitNextSteps({ ...manager, zone }, { ...unit, marketRent: null }, new Date('2026-12-30T00:00:00.000Z'), signals).at(-1)?.detail;
    expect(said('America/Chicago')).toBe('Rohan Das applied Dec 29 · in screening');
    expect(said()).toBe('Rohan Das applied Dec 30 · in screening');
  });

  it('renders one lease card, read-only unit facts and empty-state next steps', () => {
    const html = renderToStaticMarkup(<UnitOverview who={manager} unit={unit} />);

    expect(html).toContain('Lease terms');
    expect(html).not.toContain('Current lease');
    expect(html).toContain('Asking rent');
    expect(html).toMatch(/<button class="action action-secondary" type="button" aria-label="Edit unit"[^>]*>.*?<span>Edit<\/span><\/button>/);
    expect(html).not.toContain('Maintenance at a glance');
    expect(html).not.toContain('<dt>Status</dt>');
    expect(html).toContain('Unit facts');
    expect(html).toContain('Dishwasher');
    expect(html).toContain('Balcony or patio');
    expect(html).toContain('Create a lease for this unit');
    expect(html).not.toContain('Photos &amp; documents');
    expect(html).not.toContain('Unit documents');
    expect(html).toContain('No active lease on this unit.');
  });
});
