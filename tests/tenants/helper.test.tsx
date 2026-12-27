// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Area, Viewer } from '@/lib/auth/areas';
import type { TenantDetail } from '@/lib/tenants/queries';

/** A tenant's own page, by whoever opens it. */

const fixture = vi.hoisted(() => ({
  who: { organizationId: 'org-1', role: 'MANAGER' } as Viewer,
  detail: null as TenantDetail | null,
  read: vi.fn(),
  post: vi.fn(),
  payable: vi.fn(async () => []),
  repairs: vi.fn(),
  autopays: vi.fn(),
  ending: vi.fn(),
  setHeader: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/tenants/alex',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/auth/access', () => ({ requireArea: async () => fixture.who }));
vi.mock('@/components/shell/PageHeader', () => ({
  PageHeader: (props: unknown) => {
    fixture.setHeader(props);
    return null;
  },
}));
vi.mock('@/lib/tenants/queries', () => ({
  organizationTenants: (...given: unknown[]) => {
    fixture.read(given[3]);
    return { detail: async () => fixture.detail };
  },
}));
vi.mock('@/lib/auth/accounts', () => ({ tenantLogin: async () => null }));
vi.mock('@/lib/mail/channel', () => ({ sessionChannel: async () => ({ mode: 'off' }) }));
vi.mock('@/lib/maintenance', () => ({ listTenantRequests: fixture.repairs }));
vi.mock('@/lib/autopay/office', async (original) => ({
  ...(await original<typeof import('@/lib/autopay/office')>()),
  tenantAutopays: fixture.autopays,
}));
vi.mock('@/lib/ledger', () => ({ ensureRentCharges: fixture.post }));
vi.mock('@/lib/leases/ended', () => ({ loadEnding: fixture.ending }));
vi.mock('@/app/(manager)/leases/ending-actions', () => ({}));
vi.mock('@/lib/ledger/received', () => ({ payableLeases: fixture.payable }));
vi.mock('@/app/(manager)/tenants/actions', () => ({
  addNoteAction: vi.fn(),
  inviteTenantAction: vi.fn(),
  moveInAction: vi.fn(),
  moveOutAction: vi.fn(),
  updateTenantAction: vi.fn(),
}));

const { default: TenantDetailPage } = await import('@/app/(manager)/tenants/[id]/page');
const { leads } = await import('@/lib/auth/areas');
const { listedFor } = await import('@/lib/storage/lists');

const manager: Viewer = { organizationId: 'org-1', role: 'MANAGER' };
const helper = (...areas: Area[]): Viewer => ({ ...manager, role: 'HELPER', areas });
const day = (value: string) => new Date(`${value}T00:00:00Z`);

const person = { id: 'alex', name: 'Alex Rivera', email: 'alex@example.test', phone: null };
const lease = {
  id: 'lease-1',
  unitId: 'home-1',
  status: 'ACTIVE',
  term: 'FIXED',
  startDate: day('2026-09-01'),
  endDate: day('2027-08-31'),
  createdAt: day('2026-08-01'),
  signedAt: day('2026-08-10'),
  noticeGivenAt: null,
  moveOutDate: null,
  monthlyRent: '1850.00',
  deposit: '900.00',
  occupants: 'Alex Rivera',
  unit: {
    id: 'home-1',
    number: '4B',
    isImplicit: false,
    property: { id: 'maple', name: 'Maple Court', type: 'MULTI_UNIT' },
    leases: [],
  },
  documents: [],
  charges: [],
  payments: [
    {
      id: 'paid',
      amount: '1234.00',
      status: 'SUCCEEDED',
      paidAt: day('2026-12-02'),
      createdAt: day('2026-12-02'),
      refundedAt: null,
      providerReference: null,
      paidWith: 'CHECK',
      checkNumber: '1042',
      failure: null,
      note: null,
      depositReturnId: null,
    },
  ],
  tenants: [{ tenantId: 'alex', tenant: person }],
};
const detail = {
  tenant: {
    ...person,
    emergencyContactName: null,
    emergencyContactPhone: null,
    emergencyContactRelationship: null,
    notes: [{ createdAt: day('2026-12-05'), body: 'Asked for a parking space', authorName: 'Jo' }],
  },
  leases: [lease],
  owes: [{ lease, cents: 61_600, late: true }],
  currentLease: lease,
  nextLease: null,
  balanceCents: 61_600,
  status: 'LATE',
};
const leak = {
  id: 'leak',
  propertyId: 'maple',
  unitId: 'home-1',
  title: 'Leaking tap',
  status: 'NEW',
  createdAt: day('2026-12-20'),
};
const autopay = {
  tenantId: 'alex',
  unitId: 'home-1',
  next: [{ leaseId: 'lease-1', on: day('2027-01-01'), dueDate: day('2027-01-01'), cents: 185_000 }],
  failed: [],
  paused: false,
};

const headings = () =>
  screen.getAllByRole('heading', { level: 2 }).map(({ textContent }) => textContent);
const jumps = () =>
  within(screen.getByRole('navigation', { name: 'Tenant profile sections' }))
    .getAllByRole('link')
    .map(({ textContent }) => textContent);
const words = () => document.body.textContent!;
/** Every way out of the page, the ones in its header included. */
const ways = () => [
  ...screen
    .getAllByRole('link', { hidden: true })
    .map((link) => link.getAttribute('href')!)
    .filter((href) => href.startsWith('/')),
  ...fixture.setHeader.mock.calls.flatMap(([{ actions, back }]) =>
    [back, ...actions].map(({ href }: { href: string }) => href),
  ),
];
async function show(
  who: Viewer,
  asked: Record<string, string> = {},
  leases: Record<string, unknown>[] = [lease],
) {
  fixture.who = who;
  // What the page asks for is what it is given: nobody owes anything without the books.
  const money = who.role === 'MANAGER' || who.areas!.includes('MONEY');
  fixture.detail = {
    ...detail,
    leases,
    currentLease: leases.find(({ status }) => status === 'ACTIVE') ?? null,
    ...(money
      ? {}
      : {
          status: 'CURRENT',
          balanceCents: 0,
          owes: [],
          leases: leases.map((one) => ({ ...one, payments: [] })),
        }),
  } as unknown as TenantDetail;
  render(
    await TenantDetailPage({
      params: Promise.resolve({ id: 'alex' }),
      searchParams: Promise.resolve(asked),
    }),
  );
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-26T15:00:00Z'), toFake: ['Date'] });
  window.HTMLDialogElement.prototype.showModal = vi.fn();
  window.HTMLDialogElement.prototype.close = vi.fn();
  fixture.repairs.mockResolvedValue([leak]);
  fixture.autopays.mockResolvedValue([autopay]);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('a tenant’s own page', () => {
  it('has everything for a manager', async () => {
    await show(manager, { record: '1' });
    expect(fixture.read).toHaveBeenCalledWith({ money: true, files: listedFor(manager) });
    expect(fixture.post).toHaveBeenCalledOnce();
    expect(jumps()).toEqual([
      'Lease',
      'Payments',
      'Documents',
      'Move dates',
      'Contact',
      'Repairs',
      'History',
    ]);
    expect(headings()).toEqual(expect.arrayContaining(['Payment history', 'Repairs']));
    expect(words()).toContain('Outstanding balance$616.00');
    expect(words()).toContain('$1,234.00');
    expect(words()).toContain('Leaking tap');
    expect(words()).toContain('Autopay$1,850 on Jan 1');
    expect(ways()).toContain('/inbox?with=alex');
  });

  it('is without the books and the repairs for a helper who finds the tenants', async () => {
    const hope = helper('LEASING');
    await show(hope, { record: '1' });
    expect(fixture.read).toHaveBeenCalledWith({ money: false, files: listedFor(hope) });
    // Nothing of it is even read, and an address that asks to record a payment does nothing.
    for (const never of [fixture.post, fixture.payable, fixture.autopays, fixture.repairs])
      expect(never).not.toHaveBeenCalled();
    expect(jumps()).toEqual(['Lease', 'Documents', 'Move dates', 'Contact', 'History']);
    expect(headings()).toEqual([
      'Lease summary',
      'Documents',
      'Move-in / move-out',
      'Contact',
      'Notes and history',
    ]);
    expect(words()).not.toMatch(/balance|payment history|autopay|ledger|repair|1,234|616/i);
    // The lease and its notes are their work.
    expect(words()).toContain('$1,850.00');
    expect(words()).toContain('Asked for a parking space');
    expect(ways()).toContain('/inbox?with=alex');
    expect(ways().filter((href) => !leads(hope, href))).toEqual([]);
  });

  it('says when somebody left, and lets that be put right', async () => {
    const card = () => {
      const heading = screen.getByRole('heading', { name: 'Move-in / move-out' });
      return heading.closest<HTMLElement>('#move-dates')!;
    };
    const buttons = () => [...card().querySelectorAll(':scope > div > button')];
    const names = () =>
      buttons().map((button) => button.getAttribute('aria-label') ?? button.textContent);
    const past = (over: Record<string, unknown>) => ({
      ...lease,
      ...{ status: 'ENDED', moveOutDate: day('2026-11-20'), ...over },
    });
    const days = { value: '2026-11-20', min: '2026-09-01', max: '2026-12-26' };
    const reopen = { draft: false, rent: true, autopay: [] };
    const older = past({ id: 'older', startDate: day('2025-09-01'), endDate: day('2026-08-31') });
    fixture.ending.mockResolvedValue({ days, reopen });
    await show(manager, {}, [{ ...older, moveOutDate: null }, past({})]);
    expect(card().textContent).toContain('Moved out Nov 20, 2026 · Maple Court · Unit 4B');
    expect(names()).toEqual(['Edit date', 'Undo move-out']);
    const now = expect.any(Date);
    expect(fixture.ending).toHaveBeenCalledExactlyOnceWith('org-1', 'lease-1', {
      ...{ now, money: true },
    });
    cleanup();

    // Somebody else lives there by now.
    fixture.ending.mockResolvedValue({ days, reopen: null });
    await show(helper('LEASING'), {}, [past({})]);
    expect(names()).toEqual(['Edit date']);
    expect(fixture.ending).toHaveBeenLastCalledWith('org-1', 'lease-1', { now, money: false });
    cleanup();

    // Nobody has left while they still have a lease, and nobody can who never moved in.
    fixture.ending.mockClear();
    await show(manager, {}, [older, lease]);
    expect(card().textContent).toContain('Moved in');
    cleanup();
    await show(manager, {}, [past({ status: 'TERMINATED', moveOutDate: lease.startDate })]);
    expect(card().textContent).toContain('No move-in to record.');
    expect(fixture.ending).not.toHaveBeenCalled();
  });

  it('has the repairs too for whoever looks after them', async () => {
    const hope = helper('LEASING', 'REPAIRS');
    await show(hope);
    expect(jumps()).toContain('Repairs');
    expect(jumps()).not.toContain('Payments');
    expect(words()).toContain('Leaking tap');
    expect(screen.getByRole('link', { name: 'New repair' })).toBeTruthy();
    expect(fixture.autopays).not.toHaveBeenCalled();
    expect(ways().filter((href) => !leads(hope, href))).toEqual([]);
  });

  it('has the books too for whoever keeps them', async () => {
    const hope = helper('LEASING', 'MONEY');
    await show(hope, { record: '1' });
    expect(fixture.payable).toHaveBeenCalledOnce();
    expect(jumps()).toContain('Payments');
    expect(jumps()).not.toContain('Repairs');
    expect(words()).toContain('Outstanding balance$616.00');
    expect(fixture.repairs).not.toHaveBeenCalled();
    expect(ways().filter((href) => !leads(hope, href))).toEqual([]);
  });
});
