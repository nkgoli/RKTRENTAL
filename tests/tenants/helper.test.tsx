// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TenantLogin } from '@/lib/auth/accounts';
import type { Area, Viewer } from '@/lib/auth/areas';
import type { PeopleView } from '@/lib/leases/people-fields';
import type { TenantDetail } from '@/lib/tenants/queries';
import { browserParts } from '../lease-editor/fixture';

/** A tenant's own page, by whoever opens it. */

const fixture = vi.hoisted(() => ({
  who: { organizationId: 'org-1', role: 'MANAGER' } as Viewer,
  detail: null as TenantDetail | null,
  login: null as TenantLogin | null,
  channels: vi.fn(),
  read: vi.fn(),
  post: vi.fn(),
  payable: vi.fn(async () => []),
  repairs: vi.fn(),
  autopays: vi.fn(),
  stop: vi.fn(),
  ending: vi.fn(),
  people: vi.fn<(...asked: unknown[]) => Promise<PeopleView | null>>(),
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
vi.mock('@/lib/auth/accounts', () => ({ tenantLogin: async () => fixture.login }));
vi.mock('@/components/notifications/server', () => ({ loadReminderChannels: fixture.channels }));
vi.mock('@/app/(manager)/notifications/actions', () => ({ setRemindersAction: vi.fn() }));
vi.mock('@/lib/mail/channel', () => ({ sessionChannel: async () => ({ mode: 'off' }) }));
vi.mock('@/lib/maintenance', () => ({ listTenantRequests: fixture.repairs }));
vi.mock('@/lib/autopay/office', async (original) => ({
  ...(await original<typeof import('@/lib/autopay/office')>()),
  tenantAutopays: fixture.autopays,
}));
vi.mock('@/lib/ledger', async (original) => ({
  ...(await original<typeof import('@/lib/ledger')>()),
  ensureRentCharges: fixture.post,
}));
vi.mock('@/lib/leases/ended', () => ({ loadEnding: fixture.ending }));
vi.mock('@/app/(manager)/leases/ending-actions', () => ({}));
vi.mock('@/lib/leases/people', () => ({ loadPeople: fixture.people }));
vi.mock('@/app/(manager)/leases/people-actions', () => ({
  moveOutPersonAction: vi.fn(),
  moveOutAllAction: vi.fn(),
}));
vi.mock('@/lib/ledger/received', () => ({ payableLeases: fixture.payable }));
vi.mock('@/app/(manager)/payments/actions', async (original) => ({
  ...(await original<typeof import('@/app/(manager)/payments/actions')>()),
  stopAutopayAction: fixture.stop,
}));
vi.mock('@/components/notes/actions', () => ({
  addNoteAction: vi.fn(),
  deleteNoteAction: vi.fn(),
  saveNoteAction: vi.fn(),
}));
vi.mock('@/app/(manager)/tenants/actions', () => ({
  deleteTenantAction: vi.fn(),
  inviteTenantAction: vi.fn(),
  loadMergeChoicesAction: vi.fn(),
  loadTenantRemovalAction: vi.fn(),
  mergeTenantAction: vi.fn(),
  moveInAction: vi.fn(),
  moveOutAction: vi.fn(),
  turnOffLoginAction: vi.fn(),
  updateTenantAction: vi.fn(),
}));

const { default: TenantDetailPage } = await import('@/app/(manager)/tenants/[id]/page');
const { leads } = await import('@/lib/auth/areas');
const { listedFor } = await import('@/lib/storage/lists');
const { ownLeases } = await import('@/lib/tenants/own-leases');
const { check, entries, on, online, wentBack } = await import('../payments/shown');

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
  payments: [] as { status: string; paymentMethodId: string | null }[],
  balanceCents: 61_600,
  history: entries([check({ amountCents: 123_400, note: null })]),
  tenants: [{ tenantId: 'alex', tenant: person }],
};
const detail = {
  tenant: {
    ...person,
    emergencyContactName: null,
    emergencyContactPhone: null,
    emergencyContactRelationship: null,
    ...{ emailRemindersEnabled: true, smsRemindersEnabled: false, user: null },
    notes: [
      {
        ...{ id: 'n2', createdAt: day('2026-12-06'), body: 'Got one', authorName: 'Jo' },
        editedAt: day('2026-12-07'),
      },
      {
        ...{ id: 'n1', createdAt: day('2026-12-05'), authorName: 'Jo', editedAt: null },
        body: 'Asked for a parking space\nand a second key',
      },
    ],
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
/** What somebody wrote about them, with its menu. */
const notes = () =>
  screen
    .getAllByRole('button', { name: /^More for “/ })
    .map((menu) => menu.closest<HTMLElement>('li')!);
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
  /** The days that were theirs alone, by lease: when they came later than others, or left before. */
  days: Record<string, { joinedOn?: Date; leftOn?: Date }> = {},
) {
  fixture.who = who;
  // What the page asks for is what it is given: nobody owes anything without the books.
  const money = who.role === 'MANAGER' || who.areas!.includes('MONEY');
  const on = leases.map((one) => ({
    lease: (money
      ? one
      : { ...one, balanceCents: 0, history: [] }) as unknown as TenantDetail['leases'][number],
    ...{ joinedOn: null, addedAt: null, ...days[one.id as string] },
  }));
  const own = ownLeases(
    {
      leases: on.filter(({ leftOn }) => !leftOn),
      formerLeases: on.flatMap(({ leftOn, ...one }) => (leftOn ? [{ ...one, leftOn }] : [])),
    },
    new Date(),
  );
  const current = own.find(({ standing }) => standing === 'ACTIVE') ?? null;
  fixture.detail = {
    ...detail,
    leases: own,
    currentLease: current,
    ...(money
      ? { owes: current ? [{ ...detail.owes[0], lease: current }] : [] }
      : { status: 'CURRENT', balanceCents: 0, owes: [] }),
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
  browserParts();
  fixture.repairs.mockResolvedValue([leak]);
  fixture.autopays.mockResolvedValue([autopay]);
  fixture.people.mockResolvedValue(null);
  fixture.channels.mockResolvedValue({ EMAIL: { mode: 'live' }, SMS: { mode: 'unavailable' } });
  fixture.login = null;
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

  it('lets a manager turn their autopay off, and says what still arrives', async () => {
    fixture.stop.mockResolvedValue({ saved: true });
    const ask = () => {
      fireEvent.click(screen.getByRole('button', { name: 'Turn off Alex’s autopay' }));
      return screen.getByRole('dialog', { name: 'Turn off Alex’s autopay?' });
    };
    // A payment that somebody entered by hand is never on its way.
    const byHand = { status: 'PENDING', paymentMethodId: null };
    const paid = { status: 'SUCCEEDED', paymentMethodId: 'bank' };
    await show(manager, {}, [{ ...lease, payments: [byHand, paid] }]);
    expect(ask().textContent).toContain('Alex gets an email.');
    expect(ask().textContent).not.toContain('on its way');
    cleanup();
    await show(manager, {}, [
      { ...lease, payments: [paid, { status: 'PENDING', paymentMethodId: 'bank' }] },
    ]);
    const dialog = ask();
    expect(dialog.textContent).toContain('What is on its way still arrives.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Turn off' }));
    await waitFor(() => expect(fixture.stop).toHaveBeenCalledExactlyOnceWith('alex', 'home-1'));
  });

  it('lists what came in and what went back, with what can be done about each', async () => {
    const rent = check({ amountCents: 120_000 });
    const bounced = check({
      ...{ id: 'p0', checkNumber: '1040', note: null, paidAt: on('2026-11-03') },
      ...{ status: 'FAILED', failure: 'returned', returnedOn: on('2026-11-09') },
    });
    const earlier = online({ id: 'p3', paidAt: on('2026-10-02') });
    const first = online({ id: 'p4', paidAt: on('2026-09-02') });
    const history = entries([
      ...[rent, wentBack(rent, 5_000, { refundNote: 'Paid twice' }), bounced],
      ...[earlier, first, wentBack(first, 5_000, { refundedWith: null })],
    ]);
    await show(manager, {}, [{ ...lease, history }]);
    const payments = document.querySelector<HTMLElement>('#payment-history')!;
    const rows = within(payments).getAllByRole<HTMLTableRowElement>('row').slice(1);
    const cells = (row: HTMLTableRowElement) => [...row.cells].map((cell) => cell.textContent);
    expect(rows.map(cells)).toEqual([
      [
        ...['Dec 3, 2026', 'Check 1042 · Dropped off', '$1,250.00', 'Received'],
        'EditRefundMark as returnedChange lease',
      ],
      ['Dec 10, 2026', 'Refund · Cash · Paid twice', '−$50.00', '', 'Edit'],
      [
        ...['Nov 3, 2026', 'Check 1040 · Returned Nov 9, 2026', '$1,850.00', 'Returned'],
        'Edit paymentEdit returnChange lease',
      ],
      ['Oct 2, 2026', 'Online payment', '$1,850.00', 'Received', 'RefundAdd note'],
      ['Sep 2, 2026', 'Online payment', '$1,900.00', 'Received', 'RefundAdd note'],
      ['Dec 10, 2026', 'Refund · Online', '−$50.00', '', ''],
    ]);
    // On a phone, the first three payments with what went back of them.
    expect(rows.map((row) => row.dataset.more)).toEqual([
      ...[undefined, undefined, undefined, undefined],
      ...['true', 'true'],
    ]);
    expect(within(payments).getByRole('link', { name: 'Check 1042' }).getAttribute('href')).toBe(
      '/leases/lease-1?tab=payments',
    );

    // Whatever is done about one of them is worked out with what is owed on that lease.
    fireEvent.click(within(payments).getByRole('button', { name: /^More about Check 1042/ }));
    fireEvent.click(within(rows[0]).getByRole('button', { name: 'Refund' }));
    const dialog = screen.getByRole('dialog', { name: 'Refund payment' });
    expect(within(dialog).getByText('Leaves $1,816.00 open')).toBeTruthy();
  });

  it('is without the books and the repairs for a helper who finds the tenants', async () => {
    const hope = helper('LEASING');
    await show(hope, { record: '1' });
    expect(fixture.read).toHaveBeenCalledWith({ money: false, files: listedFor(hope) });
    // Nothing of it is even read, and an address that asks to record a payment does nothing.
    for (const never of [
      ...[fixture.post, fixture.payable, fixture.autopays, fixture.repairs, fixture.channels],
    ])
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
    // The lease and its notes are their work, and so is who is on the list of tenants.
    expect(words()).toContain('$1,850.00');
    expect(words()).toContain('Asked for a parking space');
    expect(notes()).toHaveLength(2);
    for (const name of ['Delete tenant', 'Merge tenant'])
      expect(screen.getByRole('button', { name })).toBeTruthy();
    expect(ways()).toContain('/inbox?with=alex');
    expect(ways().filter((href) => !leads(hope, href))).toEqual([]);
  });

  it('lets whoever wrote a note put it right, and says when somebody did', async () => {
    await show(manager);
    expect(notes().map(({ textContent }) => textContent)).toEqual([
      expect.stringMatching(/^Got oneDec 6, 2026 · Note · Jo · Edited/),
      expect.stringMatching(
        /^Asked for a parking space\nand a second keyDec 5, 2026 · Note · Jo(?! )/,
      ),
    ]);
    // What the app itself says about them stays.
    const line = screen.getByText(/^Move-in: /).closest('li')!;
    expect(within(line).queryByRole('button')).toBeNull();
  });

  it('has a switch for every way they can be reminded of rent', async () => {
    const switches = () =>
      screen.queryAllByRole('switch').map((one) => one.getAttribute('aria-label'));
    await show(manager);
    expect(fixture.channels).toHaveBeenCalledExactlyOnceWith('org-1');
    expect(switches()).toEqual(['Rent reminders by email']);
    expect(words()).toContain('Rent reminders by email · alex@example.test');
    cleanup();
    fixture.channels.mockResolvedValue({ EMAIL: { mode: 'live' }, SMS: { mode: 'live' } });
    await show(helper('LEASING', 'MONEY'));
    expect(switches()).toEqual(['Rent reminders by email', 'Rent reminders by text']);
    expect(words()).toContain('Rent reminders by text · no phone on file');
    cleanup();
    fixture.channels.mockResolvedValue({
      ...{ EMAIL: { mode: 'unavailable' }, SMS: { mode: 'unavailable' } },
    });
    await show(manager);
    expect(screen.queryByRole('list', { name: 'Rent reminders' })).toBeNull();
  });

  it('says that autopay ends with their login, to whoever may know about it', async () => {
    fixture.login = {
      ...{ state: 'active', email: 'alex@example.test', contact: 'alex@example.test' },
      ...{ taken: false, mail: null, expired: false, signing: false },
    };
    const ask = async (who: Viewer) => {
      cleanup();
      await show(who);
      fireEvent.click(screen.getByRole('button', { name: 'Turn off login' }));
      return screen.getByRole('dialog', { name: 'Turn off Alex’s login?' }).textContent;
    };
    expect(await ask(manager)).toContain('Autopay stops too.');
    expect(await ask(helper('LEASING'))).not.toMatch(/autopay/i);
    // It is somebody else's on the same lease.
    fixture.autopays.mockResolvedValue([{ ...autopay, tenantId: 'casey' }]);
    expect(await ask(manager)).not.toMatch(/autopay/i);
  });

  const card = () => {
    const heading = screen.getByRole('heading', { name: 'Move-in / move-out' });
    return heading.closest<HTMLElement>('#move-dates')!;
  };
  const names = () =>
    [...card().querySelectorAll(':scope > div > button')].map(
      (button) => button.getAttribute('aria-label') ?? button.textContent,
    );

  it('says when somebody left, and lets that be put right', async () => {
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

  /** Alex with others on the same lease. */
  const with_ = (change: Partial<PeopleView['renters'][number]> = {}): PeopleView => ({
    ...{ today: '2026-12-26', start: '2026-09-01', last: '2027-08-31', started: true },
    ...{ people: ['alex', 'casey'], signing: null, signers: [], later: [] },
    renters: [
      ...[{ ...{ id: 'alex', name: 'Alex Rivera', since: '2026-09-01' }, left: null }],
      ...[{ ...{ id: 'casey', name: 'Casey Rivera', since: '2026-09-01' }, left: null }],
    ].map((one) => ({ ...one, autopay: false, ...(one.id === 'alex' && change) })),
  });
  const now = expect.any(Date);

  it('asks who moved out where others live there too', async () => {
    fixture.people.mockResolvedValue(with_());
    await show(manager);
    expect(fixture.people).toHaveBeenCalledExactlyOnceWith('org-1', 'lease-1', {
      ...{ now, money: true },
    });
    expect(names()).toEqual(['Record move-out', 'Edit dates']);
    fireEvent.click(within(card()).getByRole('button', { name: 'Record move-out' }));
    const who = screen.getByRole('radiogroup', { name: 'Who moved out' });
    expect(who.textContent).toBe('Only AlexEveryone');
    cleanup();
    // Alone, they end the lease with it.
    fixture.people.mockResolvedValue({
      ...with_(),
      ...{ people: ['alex'], renters: with_().renters.slice(0, 1) },
    });
    await show(helper('LEASING'));
    expect(fixture.people).toHaveBeenLastCalledWith('org-1', 'lease-1', { now, money: false });
    expect(names()).toEqual(['Record move-out']);
    expect(screen.queryByRole('radiogroup')).toBeNull();
  });

  it('says when somebody moved in after the others', async () => {
    const joinedOn = day('2026-11-15');
    fixture.people.mockResolvedValue(with_({ since: '2026-11-15' }));
    await show(manager, {}, [lease], { 'lease-1': { joinedOn } });
    expect(card().textContent).toContain('Moved in Nov 15, 2026 · Maple Court · Unit 4B');
    expect(words()).toContain(
      'Move-in: Maple Court · Unit 4BNov 15, 2026 · Lease began Sep 1, 2026',
    );
    // What happened before was without them.
    expect(words()).not.toMatch(/Lease (drafted|signed)/);
    expect(names()).toEqual(['Record move-out', 'Edit dates']);
  });

  it('says when somebody left before the others, and lets that be put right', async () => {
    const days = { 'lease-1': { leftOn: day('2026-11-20') } };
    fixture.people.mockResolvedValue({ ...with_({ left: '2026-11-20' }), people: ['casey'] });
    await show(manager, {}, [lease], days);
    expect(card().textContent).toContain('Moved out Nov 20, 2026 · Maple Court · Unit 4B');
    expect(names()).toEqual(['Edit dates', 'Undo move-out']);
    expect(words()).toContain('Move-out: Maple Court · Unit 4BNov 20, 2026 · Others stayed');
    expect(words()).toContain('Ended');
    expect(words()).not.toContain('Active');
    // The lease goes on, so nothing about its own end can be put right here.
    expect(fixture.ending).not.toHaveBeenCalled();
    cleanup();
    // Once that is over as well, the day stays as it is.
    fixture.people.mockResolvedValue(null);
    await show(manager, {}, [{ ...lease, status: 'ENDED', moveOutDate: day('2026-12-20') }], days);
    expect(card().textContent).toContain('Moved out Nov 20, 2026');
    expect(names()).toEqual([]);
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
