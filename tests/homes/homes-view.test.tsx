// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  repair: vi.fn(),
  pay: vi.fn(),
  open: vi.fn(),
  preview: vi.fn(),
  dispatch: vi.fn(),
  add: vi.fn(),
  papers: vi.fn(),
  facts: vi.fn(),
  keep: vi.fn(),
  note: vi.fn(),
  cost: vi.fn(),
  income: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({}),
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('@/app/(manager)/properties/home-actions', () => ({
  loadTodayAction: mocks.load,
  saveRepairAction: mocks.repair,
  addTenantsAction: mocks.add,
  loadFactsAction: mocks.facts,
  saveFactsAction: mocks.keep,
}));
vi.mock('@/components/notes/actions', () => ({ addNoteAction: mocks.note }));
vi.mock('@/app/(manager)/leases/paper-actions', () => ({ loadPapersAction: mocks.papers }));
vi.mock('@/app/(manager)/returns/actions', () => ({
  saveExpenseAction: mocks.cost,
  saveIncomeAction: mocks.income,
  removeIncomeAction: vi.fn(),
  removeExpenseAction: vi.fn(),
}));
vi.mock('@/app/(manager)/payments/actions', () => ({ savePaymentAction: mocks.pay }));
vi.mock('@/app/(manager)/notifications/actions', () => ({
  openReminder: mocks.open,
  previewReminder: mocks.preview,
  dispatchReminder: mocks.dispatch,
}));

import { HomesView } from '@/components/homes/HomesView';
import { NoHomes } from '@/components/homes/NoHomes';
import { follow } from '@/components/shell/go';
import { MemberContext } from '@/components/shell/member';
import { ToastProvider } from '@/components/ui';
import type { Area, Member } from '@/lib/auth/areas';
import { homesFor } from '@/lib/homes/seen';
import type { Homes, OpenRepair } from '@/lib/homes/types';
import { pressButton } from '../press';
import {
  building,
  condition,
  deposit,
  home,
  homesOf,
  repair,
  site,
  today,
  TODAY,
  until,
  vacant,
} from './sample';

const late = home('2b', {
  people: [{ id: 'dana', name: 'Dana Das', phone: '(512) 555-0142', email: 'dana@example.com' }],
  state: 'late',
  openCents: 99_750,
  owesCents: 99_750,
  gotCents: 85_250,
});
const paid = home('2a', { repairs: [repair('sink')] });
const empty = vacant('1b', { applicants: 5 });
const ending = home('1a', {
  people: [{ id: 'kim', name: 'Kim Lee', phone: null, email: 'kim@example.com' }],
  lease: {
    id: 'l-1a',
    from: '2026-02-01',
    to: '2027-01-31',
    monthly: null,
    leaves: null,
    next: null,
    offer: null,
  },
  repairs: [repair('heat', { title: 'No heat', urgent: true })],
});
const floors = {
  columns: 2,
  homes: [
    { ...paid, row: 1, column: 1 },
    { ...late, row: 1, column: 2 },
    { ...ending, row: 2, column: 1 },
    { ...empty, row: 2, column: 2 },
  ],
};
const all = homesOf(building([], floors));

beforeEach(() => {
  vi.resetAllMocks();
  window.history.replaceState(null, '', '/properties');
  window.matchMedia = vi.fn((query: string) => ({
    matches: query === '(pointer: fine)',
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
  window.localStorage.clear();
  window.sessionStorage.clear();
  mocks.load.mockResolvedValue(today(all));
});
afterEach(cleanup);

function show(address = '/properties', homes: Homes = all, who: Member = { role: 'MANAGER' }) {
  window.history.replaceState(null, '', address);
  return render(
    <MemberContext.Provider value={who}>
      <ToastProvider>
        <HomesView
          today={today(homesFor(who, homes), { who })}
          vendors={['Keyline Services']}
          email
          archived={0}
        />
      </ToastProvider>
    </MemberContext.Provider>,
  );
}
const address = () => window.location.pathname + window.location.search;
const tile = (name: RegExp) => screen.getByRole('link', { name });
const panel = (name: string) => within(screen.getByRole('complementary', { name }));
const noPanel = () => expect(screen.queryByRole('complementary')).toBeNull();
const buttons = (box: ReturnType<typeof panel>) =>
  [...box.getAllByRole('button'), ...box.getAllByRole('link')].map((one) => one.textContent);
const sent = (action: typeof mocks.pay) =>
  Object.fromEntries(action.mock.lastCall!.at(-1) as FormData);

describe('all homes', () => {
  it('stand in their building with what the rent says about them', () => {
    show();
    expect(
      within(screen.getByRole('region', { name: 'Maple Court' }))
        .getAllByRole('link')
        .flatMap((link) => link.getAttribute('aria-label') ?? []),
    ).toEqual([
      'Maple Court 2A, Alex Rivera, December paid',
      'Maple Court 2B, Dana Das, $997.50 late',
      'Maple Court 1A, Kim Lee, December paid',
      'Maple Court 1B, Vacant',
    ]);
    expect(screen.getByRole('link', { name: 'Maple Court' }).getAttribute('href')).toBe(
      '/properties/maple',
    );
    expect(screen.getByText('$4,553 of $5,550')).toBeTruthy();
  });

  it('can be looked at for something else, and picked out, and the address keeps it', async () => {
    show();
    await userEvent.click(screen.getByRole('button', { name: 'Repairs' }));
    expect(address()).toBe('/properties?look=repairs');
    expect(tile(/1A/).getAttribute('data-mark')).toBe('late');
    await userEvent.click(screen.getByRole('button', { name: /^1\s*Open/ }));
    expect(address()).toBe('/properties?look=repairs&only=open');
    expect(screen.getByRole('button', { name: /^1\s*Open/ }).ariaPressed).toBe('true');
    // The others stay where they are, only paler.
    expect(tile(/2A/).className).not.toMatch(/off/);
    expect(tile(/2B/).className).toMatch(/off/);
    await userEvent.click(screen.getByRole('button', { name: 'Rent' }));
    expect(address()).toBe('/properties');
  });

  it('are a list as well, in the order of their numbers', async () => {
    show('/properties?only=late');
    await userEvent.click(screen.getByRole('button', { name: 'List' }));
    const rows = () =>
      screen
        .getAllByRole('row')
        .slice(1)
        .map((row) => within(row).getByRole('link').textContent);
    expect(rows()).toEqual(['Maple Court 2B']);
    await userEvent.click(screen.getByRole('button', { name: /Late/ }));
    expect(rows()).toEqual([
      'Maple Court 1A',
      'Maple Court 1B',
      'Maple Court 2A',
      'Maple Court 2B',
    ]);
    expect(address()).toBe('/properties?view=list');
  });

  it('count buildings without one, where the first can be added', async () => {
    const bare = [site({ id: 'wrong', name: 'Wrong Way' })];
    const lone = () => screen.getByRole('region', { name: 'Wrong Way' });
    const links = () =>
      within(lone())
        .getAllByRole('link')
        .map((link) => [link.ariaLabel ?? link.textContent, link.getAttribute('href')]);
    show('/properties', { ...all, bare });
    expect(links()).toEqual([
      ['Add unit to Wrong Way', '/properties/wrong#add-unit'],
      ['Wrong Way', '/properties/wrong'],
    ]);

    // In the list they come last, and are none of those that are picked out.
    await userEvent.click(screen.getByRole('button', { name: 'List' }));
    const last = () => screen.getAllByRole('row').at(-1)!;
    expect(last().textContent).toBe('Wrong WayNo homes');
    expect(within(last()).getByRole('link').getAttribute('href')).toBe('/properties/wrong');
    await userEvent.click(screen.getByRole('button', { name: /Late/ }));
    expect(last().textContent).not.toContain('Wrong Way');

    // Whoever doesn't run the company has nothing to add.
    cleanup();
    show('/properties', { ...all, bare }, { role: 'HELPER', areas: ['REPAIRS'] });
    expect(links()).toEqual([['Wrong Way', '/properties/wrong']]);
    expect(within(lone()).getByText('No homes')).toBeTruthy();
  });

  it('are a list from the start when there are hundreds', async () => {
    const many = homesOf(building(Array.from({ length: 201 }, (_, n) => home(`h${n + 1}`))));
    show('/properties', many);
    expect(screen.getAllByRole('row')).toHaveLength(202);
    await userEvent.click(screen.getByRole('button', { name: 'Buildings' }));
    expect(screen.queryByRole('table')).toBeNull();
    expect(address()).toBe('/properties?view=map');
  });
});

describe('one home', () => {
  it('opens beside the others, and closes with Back, Escape or its button', async () => {
    show();
    const { length } = window.history;
    await userEvent.click(tile(/2B/));
    expect(address()).toBe('/properties?home=2b');
    expect(window.history.length).toBe(length + 1);
    expect(tile(/2B/).getAttribute('aria-current')).toBe('true');
    // Another one in its place is not another step back.
    await userEvent.click(tile(/2A/));
    expect(address()).toBe('/properties?home=2a');
    expect(window.history.length).toBe(length + 1);
    expect(panel('Maple Court 2A').getByRole('heading', { name: '2A' })).toBeTruthy();

    fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(noPanel);
    await waitFor(() => expect(address()).toBe('/properties'));
    expect(document.activeElement).toBe(tile(/2A/));
  });

  it('is there at once when a link leads to it, and the page stays when it closes', async () => {
    show('/properties?home=2b&look=leases');
    await userEvent.click(panel('Maple Court 2B').getByRole('button', { name: 'Close' }));
    noPanel();
    expect(address()).toBe('/properties?look=leases');
  });

  it('is nothing for a home that is not there', () => {
    show('/properties?home=gone');
    noPanel();
  });

  it('offers first what is likely to be done next', async () => {
    show('/properties?home=2b');
    expect(buttons(panel('Maple Court 2B')).slice(1, 3)).toEqual([
      'Record payment',
      'Send reminder',
    ]);
    await userEvent.click(tile(/2A/));
    expect(buttons(panel('Maple Court 2A')).slice(1, 3)).toEqual(['Record payment', 'New repair']);
    await userEvent.click(tile(/1B/));
    const vacantHome = panel('Maple Court 1B');
    expect(vacantHome.getByRole('link', { name: 'Open in Leasing' }).getAttribute('href')).toBe(
      '/leasing?home=1b',
    );
    expect(vacantHome.getByRole('button', { name: 'Add tenants' })).toBeTruthy();
    expect(vacantHome.getByText('5 applicants')).toBeTruthy();
    expect(vacantHome.queryByRole('button', { name: 'Record payment' })).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Leases' }));
    await userEvent.click(tile(/1A/));
    expect(
      panel('Maple Court 1A').getByRole('link', { name: 'Offer renewal' }).getAttribute('href'),
    ).toBe('/leasing?home=1a');
    await userEvent.click(screen.getByRole('button', { name: 'Repairs' }));
    expect(panel('Maple Court 1A').getByRole('button', { name: 'Assign' })).toBeTruthy();
  });

  it('leads to the messages with each of the tenants, and with all of them', () => {
    const sam = { id: 'sam', name: 'Sam Reed', phone: null, email: null };
    const shared = home('1a', { people: [...ending.people, sam] });
    show('/properties?home=1a', homesOf(building([shared])));
    const way = (name: string) =>
      panel('Maple Court 1A').getByRole('link', { name }).getAttribute('href');
    expect(way('Message Kim Lee')).toBe('/inbox?with=kim');
    // Nobody needs an email address for that.
    expect(way('Message Sam Reed')).toBe('/inbox?with=sam');
    expect(panel('Maple Court 1A').queryByRole('link', { name: /^Email/ })).toBeNull();
  });

  it('finishes a renewal that was started, and says who comes next', () => {
    const next = { id: 'n', from: '2027-02-01', to: '2028-01-31', same: true, who: 'Kim' };
    const draft = { id: 'd1', from: '2027-02-01', who: 'Kim Lee', edited: TODAY };
    const one = (over: object) => homesOf(building([{ ...ending, ...over }]));
    const { unmount } = show('/properties?home=1a&look=leases', one({ draft }));
    const finish = panel('Maple Court 1A').getAllByRole('link', { name: 'Finish lease' });
    expect(finish.map((link) => link.getAttribute('href'))).toEqual(
      Array(2).fill('/leases/new?draft=d1'),
    );
    unmount();
    show('/properties?home=1a&look=leases', one({ lease: { ...ending.lease!, next } }));
    expect(screen.queryByRole('link', { name: 'Offer renewal' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Renewed' }).getAttribute('href')).toBe('/leases/n');
    expect(screen.getByText('Until Jan 31, 2028')).toBeTruthy();
  });

  it('says how an offer stands, and who gets a vacant home', () => {
    const offer = {
      ...{ id: 'o', rentCents: 188_000, until: '2027-12-31', sent: '2026-12-10', reminded: null },
      ...{ answer: null, answered: null },
    };
    const one = homesOf(
      building([
        { ...ending, lease: { ...ending.lease!, offer } },
        vacant('1b', { applicants: 2, chosen: { who: 'Mia Chen', on: TODAY } }),
      ]),
    );
    const { unmount } = show('/properties?home=1a&look=leases', one);
    const home = panel('Maple Court 1A');
    expect(home.queryByRole('link', { name: 'Offer renewal' })).toBeNull();
    for (const name of ['Open in Leasing', 'New lease'])
      expect(home.getByRole('link', { name }).getAttribute('href')).toBe('/leasing?home=1a');
    expect(home.getByText('Offered Dec 10')).toBeTruthy();
    unmount();
    show('/properties?home=1b', one);
    expect(panel('Maple Court 1B').getByText('Mia Chen')).toBeTruthy();
    expect(panel('Maple Court 1B').queryByText('2 applicants')).toBeNull();
  });

  it('says that a vacant home is offered, and who asked about it', () => {
    const listed = '2026-12-20';
    const asked = { count: 1, since: TODAY };
    const homes = homesOf(
      building([
        vacant('1a', { listed }),
        vacant('1b', { listed, asked }),
        vacant('2a', { listed, asked: { ...asked, count: 3 }, applicants: 2 }),
        vacant('2b'),
      ]),
    );
    const said = (id: string) => {
      const { unmount } = show(`/properties?home=${id}`, homes);
      const words = panel(`Maple Court ${id.toUpperCase()}`)
        .getByRole('heading', { name: 'Leasing' })
        .closest('section')!.textContent;
      unmount();
      return words;
    };
    expect(['1a', '1b', '2a', '2b'].map(said)).toEqual([
      'LeasingListed Dec 20',
      'Leasing1 question',
      'Leasing2 applicants',
      'LeasingNo applicants',
    ]);
  });

  it('leads to how it was when somebody moved in or out', () => {
    const alex = { id: 'alex', name: 'Alex Rivera', phone: null, email: null };
    const homes = homesOf(
      building([
        home('1a', {
          people: [alex],
          condition: [
            condition('MOVE_IN', { LANDLORD: TODAY, TENANT: TODAY }),
            condition('MOVE_OUT', { TENANT: TODAY }),
            condition('MOVE_IN', null, { leaseId: 'lease-2', who: ['Mia Chen', 'Sam Reed'] }),
          ],
        }),
        vacant('1b', { condition: [condition('MOVE_OUT')] }),
        home('2a'),
      ]),
    );
    const { unmount } = show('/properties?home=1a', homes);
    const section = panel('Maple Court 1A')
      .getByRole('heading', { name: 'Condition' })
      .closest('section')!;
    // Whose it is only has to be said of those who don't live there yet.
    expect(section.textContent).toBe(
      'ConditionMove-inConfirmedMove-outWaiting for youMove-inMia Chen, Sam ReedNot started',
    );
    expect(
      within(section)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual([
      '/leases/lease-1/condition?at=move-in',
      '/leases/lease-1/condition?at=move-out',
      '/leases/lease-2/condition?at=move-in',
    ]);
    unmount();
    // The home is free again; they left a few days ago.
    const free = show('/properties?home=1b', homes);
    expect(
      panel('Maple Court 1B').getByRole('heading', { name: 'Condition' }).closest('section')!
        .textContent,
    ).toBe('ConditionMove-outAlex Rivera12 photos, 3 notes');
    free.unmount();
    show('/properties?home=2a', homes);
    expect(panel('Maple Court 2A').queryByRole('heading', { name: 'Condition' })).toBeNull();
  });

  it('says what became of the deposit of those who left', () => {
    const homes = homesOf(
      building([
        vacant('1a', {
          deposits: [
            deposit(),
            deposit({ leaseId: 'lease-2', who: ['Mia Chen', 'Sam Reed'], due: '2026-12-23' }),
            deposit({ leaseId: 'lease-3', who: ['Bo Lind'], due: null }),
            deposit({ leaseId: 'lease-4', who: ['Ann Bell'], cents: 76_250, sent: TODAY }),
            deposit({ leaseId: 'lease-5', who: ['Kim Wu'], cents: 0, short: 15_000, sent: TODAY }),
            deposit({ leaseId: 'lease-6', who: ['Lee Das'], cents: 0, sent: TODAY }),
          ],
        }),
        home('2a'),
      ]),
    );
    const { unmount } = show('/properties?home=1a', homes);
    const section = panel('Maple Court 1A')
      .getByRole('heading', { name: 'Deposit' })
      .closest('section')!;
    const lines = within(section).getAllByRole('link');
    expect(lines.map((link) => link.closest('span')!.parentElement!.textContent)).toEqual([
      'Alex RiveraDue Jan 19, 2027',
      'Mia Chen, Sam ReedDue Dec 23',
      'Bo Lind$1,850 held',
      'Ann Bell$762.50 returned',
      'Kim Wu$150 still owed',
      'Lee DasSettled',
    ]);
    expect(lines[1].getAttribute('href')).toBe('/leases/lease-2/deposit');
    // Only the one whose last day has passed is in red.
    const states = lines.map((link) => link.closest('span')!.nextElementSibling!.className);
    expect(states[1]).not.toBe(states[0]);
    expect(new Set(states.filter((_, index) => index !== 1)).size).toBe(1);
    unmount();
    show('/properties?home=2a', homes);
    expect(panel('Maple Court 2A').queryByRole('heading', { name: 'Deposit' })).toBeNull();
  });

  it('takes tenants who have signed a lease already, once it is free', async () => {
    show('/properties?home=1b');
    await userEvent.click(panel('Maple Court 1B').getByRole('button', { name: 'Add tenants' }));
    const name = panel('Maple Court 1B').getByRole('textbox', { name: 'Name' });
    await waitFor(() => expect(document.activeElement).toBe(name));
    await userEvent.type(name, 'Dana Whitfield');
    mocks.add.mockResolvedValue({ saved: true, leaseId: 'new', emails: [] });
    const rented = homesOf(
      building([
        home('1b', {
          people: [{ id: 'dw', name: 'Dana Whitfield', phone: null, email: null }],
        }),
      ]),
    );
    mocks.load.mockResolvedValue(today(rented));
    await userEvent.click(screen.getByRole('button', { name: 'Save tenant' }));
    // The home has them at once.
    expect(await panel('Maple Court 1B').findByText('Dana Whitfield')).toBeTruthy();
    expect(mocks.add.mock.lastCall![0]).toBe('1b');
    expect(screen.getByText('Tenant added')).toBeTruthy();
    cleanup();

    // Somebody has a lease for it already.
    const starts = { id: 'l2', from: '2027-01-04', who: 'Mia Chen' };
    show('/properties?home=1b', homesOf(building([vacant('1b', { starts })])));
    expect(screen.queryByRole('button', { name: 'Add tenants' })).toBeNull();
  });

  it('says since when a lease goes on from month to month', () => {
    show('/properties?home=2a', homesOf(building([home('2a', until(null))])));
    const lease = panel('Maple Court 2A')
      .getByRole('heading', { name: 'Lease' })
      .closest('section');
    expect(lease!.textContent).toBe('LeaseOpenMonth to monthSince Oct 1, 2026');
  });

  it('says when autopay pays, and whose it is where several people live', () => {
    const next = { on: '2027-01-01', cents: 185_000 };
    const [alex, sam] = ['Alex Rivera', 'Sam Lee'].map((name) => ({
      ...late.people[0],
      id: name,
      name,
    }));
    const one = (over: object) => homesOf(building([home('2b', over)]));
    const { unmount } = show(
      '/properties?home=2b',
      one({ people: [alex], autopay: [{ person: alex.id, next, trouble: null }] }),
    );
    const line = (name: string) =>
      panel('Maple Court 2B').getByText(name, { exact: true }).parentElement!.textContent;
    expect(line('Autopay')).toBe('Autopay$1,850 on Jan 1, 2027');
    unmount();
    const { unmount: close } = show(
      '/properties?home=2b',
      one({
        people: [alex, sam],
        autopay: [
          { person: alex.id, next, trouble: 'failed' },
          { person: sam.id, next: { ...next, cents: 80_000 }, trouble: null },
        ],
      }),
    );
    expect(line('Alex’s autopay')).toBe('Alex’s autopayDidn’t go through');
    expect(line('Sam’s autopay')).toBe('Sam’s autopay$800 on Jan 1, 2027');
    close();
    // Nothing where nobody has it.
    show('/properties?home=2b', one({ people: [alex] }));
    expect(panel('Maple Court 2B').queryByText(/autopay/i)).toBeNull();
  });

  it('says to those who do not see colours how each month went', () => {
    show('/properties?home=2a');
    const months = panel('Maple Court 2A').getAllByRole('listitem');
    const said = months.map((month) => month.querySelector('.sr-only')?.textContent);
    expect(said).toContain('August: Paid late');
    expect(said).toContain('December: Paid');
  });
});

describe('what a home is like', () => {
  const facts = {
    ...{ number: '1B', bedrooms: 2, bathrooms: 1, squareFeet: null, floor: 1 },
    ...{ listedRent: 1950, marketRent: null, amenities: ['Dishwasher'] },
    ...{ hasBalconyPatio: false, status: 'VACANT' },
  };
  const edit = async (box: ReturnType<typeof panel>) => {
    await userEvent.click(box.getByLabelText(/^More about/));
    await userEvent.click(box.getByRole('button', { name: 'Edit' }));
  };

  it('is put right in its panel, which then shows it', async () => {
    mocks.facts.mockResolvedValue(facts);
    mocks.keep.mockResolvedValue({ saved: true });
    show('/properties?home=1b');
    const box = panel('Maple Court 1B');
    await edit(box);
    expect(mocks.facts).toHaveBeenCalledWith('1b');
    const number = await box.findByLabelText<HTMLInputElement>('Unit number');
    expect(box.getByRole('heading', { name: 'Edit unit' })).toBeTruthy();
    expect(document.activeElement).toBe(number);
    await userEvent.clear(box.getByLabelText('Asking rent'));
    await userEvent.type(box.getByLabelText('Asking rent'), '2050');
    mocks.load.mockClear();
    await pressButton('Save unit');
    await screen.findByText('Unit saved');
    expect(mocks.keep.mock.lastCall![0]).toBe('1b');
    expect(sent(mocks.keep)).toMatchObject({ number: '1B', listedRent: '2050' });
    expect(mocks.load).toHaveBeenCalled();
    expect(address()).toBe('/properties?home=1b');
    expect(box.queryByLabelText('Unit number')).toBeNull();
  });

  it('says where it could not be loaded or saved', async () => {
    mocks.facts.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(facts);
    show('/properties?home=1b');
    const box = panel('Maple Court 1B');
    await edit(box);
    expect((await box.findByRole('alert')).textContent).toBe(
      'The details could not be loaded. Try again.',
    );
    await userEvent.click(box.getByRole('button', { name: 'Cancel' }));
    expect(box.queryByRole('alert')).toBeNull();

    await edit(box);
    await box.findByLabelText('Unit number');
    mocks.keep.mockResolvedValue({
      problems: { number: 'This property already has a unit with that number' },
    });
    await userEvent.type(box.getByLabelText('Unit number'), 'x');
    await pressButton('Save unit');
    await box.findByText('This property already has a unit with that number');
    expect(document.activeElement).toBe(box.getByLabelText('Unit number'));
    expect(box.getByLabelText<HTMLInputElement>('Unit number').value).toBe('1Bx');
  });

  it('can be begun at the asking rent where there is none', async () => {
    mocks.facts.mockResolvedValue({ ...facts, listedRent: null });
    const none = homesOf(
      building([], {
        ...floors,
        homes: floors.homes.map((one) => (one.id === '1b' ? { ...one, rentCents: 0 } : one)),
      }),
    );
    show('/properties?home=1b', none);
    const box = panel('Maple Court 1B');
    await userEvent.click(box.getByRole('button', { name: 'Set asking rent' }));
    const rent = await box.findByLabelText<HTMLInputElement>('Asking rent');
    expect([rent.value, document.activeElement === rent]).toEqual(['', true]);
    cleanup();
    // Where there is one, it is changed like everything else.
    show('/properties?home=1b');
    expect(screen.queryByRole('button', { name: 'Set asking rent' })).toBeNull();
    cleanup();
    show('/properties?home=1b', none, { role: 'HELPER', areas: ['LEASING'] });
    expect(screen.queryByRole('button', { name: 'Set asking rent' })).toBeNull();
  });

  it('leaves the keyboard of a phone alone until a field is chosen', async () => {
    window.matchMedia = vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })) as unknown as typeof window.matchMedia;
    mocks.facts.mockResolvedValue(facts);
    show('/properties?home=1b&form=facts');
    const number = await panel('Maple Court 1B').findByLabelText('Unit number');
    expect(document.activeElement).not.toBe(number);
  });

  it('is only for whoever runs the company', async () => {
    show('/properties?home=1b', all, { role: 'HELPER', areas: ['LEASING', 'MONEY', 'REPAIRS'] });
    const box = panel('Maple Court 1B');
    await userEvent.click(box.getByLabelText(/^More about/));
    expect(box.queryByRole('button', { name: 'Edit' })).toBeNull();
    cleanup();
    show('/properties?home=1b&form=facts', all, { role: 'HELPER', areas: ['LEASING'] });
    expect(mocks.facts).not.toHaveBeenCalled();
  });
});

describe('what the team wrote down', () => {
  const note = (id: string, text: string, edited = false) => ({
    ...{ id, text, by: 'Morgan', on: '2026-12-05', edited },
  });
  const three = [note('n3', 'Third'), note('n2', 'Second'), note('n1', 'First')];
  /** The section of that name in a panel. */
  const notes = (name: string) =>
    panel(name).getByRole('heading', { name: 'Notes' }).closest('section')!;

  it('stands with the home it is about, and leads to all of it', async () => {
    const boiler = { notes: [note('b1', 'Key is in the lockbox', true)], noteCount: 1 };
    const homes = homesOf(
      building([home('1a', { notes: three, noteCount: 12 }), home('1b')], boiler),
    );
    const one = show('/properties?home=1a', homes);
    const its = notes('Maple Court 1A');
    expect([...its.querySelectorAll('li p')].map(({ textContent }) => textContent)).toEqual([
      ...['Third', 'Second', 'First'],
    ]);
    expect(within(its).getByRole('link', { name: 'All 12 notes' }).getAttribute('href')).toBe(
      '/properties/maple?unit=1a#notes',
    );
    one.unmount();
    const other = show('/properties?home=1b', homes);
    expect(notes('Maple Court 1B').textContent).toBe('NotesAdd');
    other.unmount();
    // What is about all of the building is about none of its homes.
    show('/properties?home=maple', homes);
    const whole = notes('Maple Court · Whole building');
    expect(whole.textContent).toContain('Key is in the lockboxDec 5, 2026 · Morgan · Edited');
    expect(within(whole).queryByRole('link')).toBeNull();
  });

  it('is added there, and the panel shows it', async () => {
    mocks.note.mockResolvedValue({ saved: true });
    show('/properties?home=2a');
    mocks.load.mockResolvedValue(
      today(homesOf(building([home('2a', { notes: three.slice(2), noteCount: 1 })]))),
    );
    await userEvent.click(panel('Maple Court 2A').getByRole('button', { name: 'Add note' }));
    const box = screen.getByRole('dialog');
    fireEvent.change(within(box).getByLabelText('Note'), { target: { value: 'First' } });
    await pressButton('Save', box);
    await screen.findByText('Note added');
    await waitFor(() => expect(notes('Maple Court 2A').textContent).toContain('FirstDec 5'));
    const [about, data] = mocks.note.mock.calls[0];
    expect([about, data.get('body')]).toEqual([{ unitId: '2a' }, 'First']);
    expect(address()).toBe('/properties?home=2a');
  });

  it('is about the building where that is what is open', async () => {
    mocks.note.mockResolvedValue({ saved: true });
    mocks.load.mockResolvedValue(today(all));
    const whole = 'Maple Court · Whole building';
    show('/properties?home=maple');
    await userEvent.click(panel(whole).getByRole('button', { name: 'Add note' }));
    const box = screen.getByRole('dialog');
    fireEvent.change(within(box).getByLabelText('Note'), { target: { value: 'Boiler serviced' } });
    await pressButton('Save', box);
    await screen.findByText('Note added');
    const [about, data] = mocks.note.mock.calls[0];
    expect([about, data.get('body')]).toEqual([{ propertyId: 'maple' }, 'Boiler serviced']);
  });
});

describe('what was spent', () => {
  /** The section about it in a panel. */
  const costs = (name: string) =>
    panel(name).getByRole('heading', { name: 'Costs' }).closest('section')!;
  const spent = (name: string) => [
    costs(name).textContent,
    within(costs(name)).queryByRole('link')?.getAttribute('href') ?? null,
  ];
  const add = async (name: string) => {
    await userEvent.click(panel(name).getByRole('button', { name: 'Add cost' }));
    expect(panel(name).getByRole('heading', { name: 'New cost' })).toBeTruthy();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Category' }), 'Repairs');
    await userEvent.type(screen.getByRole('textbox', { name: 'Amount' }), '180');
  };
  const whole = 'Maple Court · Whole building';

  it('this year stands with the home, and with the building for all of them', () => {
    const its = [home('1a', { spentCents: 18_000 }), home('1b')];
    const homes = homesOf(building(its, { spentCents: 1_250_050 }));
    show('/properties?home=1a', homes);
    expect(spent('Maple Court 1A')).toEqual([
      'CostsAddThis year$180',
      '/properties/maple/returns?unit=1a&period=YTD#expenses',
    ]);
    cleanup();
    show('/properties?home=1b', homes);
    expect(spent('Maple Court 1B')).toEqual(['CostsAdd', null]);
    cleanup();
    show('/properties?home=maple', homes);
    expect(spent(whole)).toEqual([
      'CostsAddThis year$12,500.50',
      '/properties/maple/returns?period=YTD#expenses',
    ]);
    cleanup();
    // A house is no more than its property.
    const elm = home('elm-home', { name: '18 Elm Street', no: '', spentCents: 9_900 });
    const house = building([elm], { ...{ id: 'elm', name: '18 Elm Street' }, spentCents: 9_900 });
    show('/properties?home=elm-home', homesOf(house));
    expect(spent('18 Elm Street')).toEqual([
      'CostsAddThis year$99',
      '/properties/elm/returns?period=YTD#expenses',
    ]);
  });

  it('is written down for the home, which then shows it', async () => {
    vi.useFakeTimers({ now: new Date(`${TODAY}T18:00:00Z`), toFake: ['Date'] });
    mocks.cost.mockResolvedValue({ saved: true, id: 'e1' });
    show('/properties?home=2a');
    mocks.load.mockResolvedValue(today(homesOf(building([home('2a', { spentCents: 18_000 })]))));
    await add('Maple Court 2A');
    // What it is for is known.
    expect(screen.queryByRole('combobox', { name: 'Property' })).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Home' })).toBeNull();
    expect(screen.getByLabelText('Date')).toHaveProperty('value', TODAY);
    await pressButton('Save cost');
    await screen.findByText('Cost added');
    expect(mocks.cost).toHaveBeenCalledExactlyOnceWith(null, expect.any(FormData));
    expect(sent(mocks.cost)).toMatchObject({
      ...{ propertyId: 'maple', unitId: '2a' },
      ...{ category: 'REPAIRS', amount: '180', occurredOn: TODAY },
    });
    expect(spent('Maple Court 2A')[0]).toBe('CostsAddThis year$180');
    expect(screen.queryByRole('button', { name: 'Show' })).toBeNull();
    expect(address()).toBe('/properties?home=2a');
    vi.useRealTimers();
  });

  it('is written down for the building where that is what is open', async () => {
    mocks.cost.mockResolvedValue({ saved: true, id: 'e1' });
    show('/properties?home=maple');
    await add(whole);
    await pressButton('Save cost');
    await screen.findByText('Cost added');
    expect(sent(mocks.cost)).toMatchObject({ propertyId: 'maple', unitId: '' });
    expect(panel(whole).queryByRole('heading', { name: 'New cost' })).toBeNull();
  });

  it.each([
    [TODAY, '2025-12-31', '?unit=2a&period=CUSTOM&from=2025-12&to=2025-12'],
    // The year goes on, and this isn't in its sum yet.
    [TODAY, '2027-01-04', '?unit=2a'],
    ['2026-11-20', '2026-12-01', '?unit=2a'],
  ])('is found where it isn’t in the sum of this year: on %s for %s', async (now, day, query) => {
    vi.useFakeTimers({ now: new Date(`${now}T18:00:00Z`), toFake: ['Date'] });
    mocks.cost.mockResolvedValue({ saved: true, id: 'e1' });
    show('/properties?home=2a', { ...all, month: now.slice(0, 7), today: now });
    await add('Maple Court 2A');
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: day } });
    await pressButton('Save cost');
    expect((await screen.findByRole('link', { name: 'Show' })).getAttribute('href')).toBe(
      `/properties/maple/returns${query}#expenses`,
    );
    vi.useRealTimers();
  });

  describe('besides what came in', () => {
    /** The section about it, which is there where something came in this year. */
    const income = (name: string) =>
      panel(name).queryByRole('heading', { name: 'Other income' })?.closest('section') ?? null;
    const its = home('1a', { otherIncomeCents: 24_000 });
    const homes = homesOf(building([its, home('1b')], { otherIncomeCents: 312_050 }));
    const came = (name: string) => [
      income(name)!.textContent,
      within(income(name)!).getByRole('link').getAttribute('href'),
    ];

    it('has it by itself, with a home and with the building', () => {
      show('/properties?home=1a', homes);
      expect(came('Maple Court 1A')).toEqual([
        'Other incomeAddThis year$240',
        '/properties/maple/returns?unit=1a&list=income&period=YTD#income',
      ]);
      cleanup();
      show('/properties?home=maple', homes);
      expect(came(whole)).toEqual([
        'Other incomeAddThis year$3,120.50',
        '/properties/maple/returns?list=income&period=YTD#income',
      ]);
      cleanup();
      // Most homes bring in nothing but their rent, and so do most buildings.
      show('/properties?home=1b', homes);
      expect(income('Maple Court 1B')).toBeNull();
      cleanup();
      show('/properties?home=maple', homesOf(building([home('1a'), home('1b')])));
      expect(income(whole)).toBeNull();
      cleanup();
      show('/properties?home=1a', homes, { role: 'HELPER', areas: ['LEASING'] });
      expect(income('Maple Court 1A')).toBeNull();
    });

    it('writes it down for the home, or for the building', async () => {
      vi.useFakeTimers({ now: new Date(`${TODAY}T18:00:00Z`), toFake: ['Date'] });
      mocks.income.mockResolvedValue({ saved: true });
      const enter = async (name: string) => {
        await userEvent.click(panel(name).getByRole('button', { name: 'Add income' }));
        expect(panel(name).getByRole('heading', { name: 'New income' })).toBeTruthy();
        const kinds = screen.getByRole('combobox', { name: 'Category' });
        await userEvent.selectOptions(kinds, 'Laundry');
        await userEvent.type(screen.getByRole('textbox', { name: 'Amount' }), '35');
        await pressButton('Save income');
        await screen.findByText('Income added');
        expect(panel(name).queryByRole('heading', { name: 'New income' })).toBeNull();
        return sent(mocks.income);
      };
      show('/properties?home=1a', homes);
      expect(await enter('Maple Court 1A')).toMatchObject({
        ...{ propertyId: 'maple', unitId: '1a', category: 'LAUNDRY', amount: '35' },
        receivedOn: TODAY,
      });
      expect(address()).toBe('/properties?home=1a');
      cleanup();
      show('/properties?home=maple', homes);
      expect(await enter(whole)).toMatchObject({ propertyId: 'maple', unitId: '' });
      expect(mocks.cost).not.toHaveBeenCalled();
      vi.useRealTimers();
    });
  });

  it('can be begun by a link, and not without the books', () => {
    show('/properties?home=2a&form=cost');
    expect(panel('Maple Court 2A').getByRole('heading', { name: 'New cost' })).toBeTruthy();
    cleanup();
    show('/properties?home=2a&form=cost', all, { role: 'HELPER', areas: ['LEASING'] });
    const box = panel('Maple Court 2A');
    expect(box.queryByRole('heading', { name: 'New cost' })).toBeNull();
    expect(box.queryByRole('heading', { name: 'Costs' })).toBeNull();
    cleanup();
    show('/properties?home=maple', all, { role: 'HELPER', areas: ['LEASING', 'REPAIRS'] });
    expect(panel(whole).getByRole('heading', { name: 'Repairs' })).toBeTruthy();
    expect(panel(whole).queryByRole('heading', { name: 'Costs' })).toBeNull();
  });
});

describe('a payment', () => {
  it('is saved for the home, which then shows what is left', async () => {
    show('/properties?home=2b');
    await pressButton('Record payment');
    const box = panel('Maple Court 2B');
    const amount = box.getByRole('textbox', { name: 'Amount' }) as HTMLInputElement;
    expect(amount.value).toBe('997.50');
    expect(document.activeElement).toBe(amount);
    await userEvent.click(box.getByRole('radio', { name: 'Zelle' }));
    mocks.pay.mockResolvedValue({ saved: true });
    const settled = { ...late, state: 'paid' as const, openCents: 0, gotCents: 185_000 };
    mocks.load.mockResolvedValue(today(homesOf(building([settled]))));
    await pressButton('Save payment');
    await screen.findByText('Payment recorded');
    expect(sent(mocks.pay)).toMatchObject({ leaseId: 'l-2b', amount: '997.50', paidWith: 'ZELLE' });
    await waitFor(() => expect(tile(/2B/).getAttribute('data-mark')).toBe('paid'));
    expect(panel('Maple Court 2B').queryByRole('textbox', { name: 'Amount' })).toBeNull();
    expect(address()).toBe('/properties?home=2b');
  });

  it('says what is wrong and keeps what was typed', async () => {
    show('/properties?home=2b&form=payment');
    // It is not asked again after reloading.
    expect(address()).toBe('/properties?home=2b');
    mocks.pay.mockResolvedValue({ problems: { paidWith: 'Choose how it was paid.' } });
    await pressButton('Save payment');
    expect((await screen.findByRole('alert')).textContent).toBe('Choose how it was paid.');
    expect(mocks.load).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('radio', { name: 'Cash' }));
    expect(screen.queryByRole('alert')).toBeNull();
    await pressButton('Cancel');
    expect(screen.getByRole('button', { name: 'Record payment' })).toBeTruthy();
  });
});

describe('a repair', () => {
  it('that was phoned in is added to the home', async () => {
    show('/properties?home=2a');
    await userEvent.click(panel('Maple Court 2A').getByRole('button', { name: 'New repair' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'What' }), 'Loose door handle');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Reported by' }), 't-2a');
    mocks.repair.mockResolvedValue({ saved: true, requestId: 'r9' });
    await pressButton('Save repair');
    await screen.findByText('Repair recorded');
    expect(mocks.repair).toHaveBeenCalledExactlyOnceWith({ unitId: '2a' }, expect.any(FormData));
    expect(sent(mocks.repair)).toMatchObject({
      title: 'Loose door handle',
      stage: 'TODO',
      tenantId: 't-2a',
      day: expect.stringMatching(/^\d{4}-\d\d-\d\d$/),
    });
    expect(screen.getByRole('link', { name: 'View' }).getAttribute('href')).toBe(
      '/maintenance/r9/edit?returnTo=%2Fproperties%3Fhome%3D2a',
    );
    expect(mocks.load).toHaveBeenCalledOnce();
  });

  it('gets somebody and a day, or is done and has a cost', async () => {
    show('/properties?home=1a&look=repairs');
    await pressButton('Assign');
    expect((screen.getByRole('radio', { name: 'Booked' }) as HTMLInputElement).checked).toBe(true);
    const who = screen.getByRole('combobox', { name: 'Who' }) as HTMLInputElement;
    expect([...who.list!.options].map(({ value }) => value)).toEqual(['Keyline Services']);
    expect(screen.queryByRole('textbox', { name: 'Cost' })).toBeNull();
    await userEvent.type(who, 'Keyline Services');
    mocks.repair.mockResolvedValueOnce({ problems: { day: 'This date is in the past.' } });
    await pressButton('Save repair');
    await screen.findByText('This date is in the past.');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Booked for')));
    expect(mocks.repair.mock.lastCall![0]).toEqual({ requestId: 'heat' });
    expect(sent(mocks.repair)).toMatchObject({ vendor: 'Keyline Services', stage: 'BOOKED' });

    await userEvent.click(screen.getByRole('radio', { name: 'Done' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Cost' }), '180');
    mocks.repair.mockRejectedValueOnce(new Error('offline'));
    await pressButton('Save repair');
    await screen.findByText('The repair could not be saved. Try again.');
    mocks.repair.mockResolvedValueOnce({ saved: true, requestId: 'heat' });
    await pressButton('Save repair');
    await screen.findByText('Repair saved');
    expect(sent(mocks.repair)).toMatchObject({ stage: 'DONE', cost: '180', title: 'No heat' });
  });
});

describe('a reminder', () => {
  const recipient = (channel: 'EMAIL' | 'SMS') => ({
    tenantId: 'dana',
    channel,
    recipient: channel === 'EMAIL' ? 'dana@example.com' : '(512) 555-0142',
    subject: channel === 'EMAIL' ? 'Rent for December' : null,
    body: `Hi Dana, $997.50 is still open. (${channel})`,
  });
  const choice = {
    id: 'l-2b',
    tenants: [{ id: 'dana', name: 'Dana Das' }],
    EMAIL: { amountCents: 99_750, dueDate: '2026-12-01', recipients: [recipient('EMAIL')] },
    SMS: { amountCents: 99_750, dueDate: '2026-12-01', recipients: [recipient('SMS')] },
  };
  const channels = { EMAIL: { mode: 'live' }, SMS: { mode: 'unavailable' } };
  const opened = (over: object = {}) => ({
    ok: true,
    value: { lease: choice, channels, ...over },
  });
  const body = () => screen.findByRole('textbox', { name: /To Dana Das/ });

  it('can be read and changed before it goes out', async () => {
    mocks.open.mockResolvedValue(opened());
    show('/properties?home=2b');
    await pressButton('Send reminder');
    expect(((await body()) as HTMLTextAreaElement).value).toBe(
      'Hi Dana, $997.50 is still open. (EMAIL)',
    );
    // With one way to send it there is nothing to choose.
    expect(screen.queryByRole('radiogroup')).toBeNull();
    await userEvent.type(await body(), ' Thank you!');
    mocks.preview.mockResolvedValue({
      ok: true,
      value: { id: 'p1', snapshot: { amountCents: 99_750 } },
    });
    mocks.dispatch.mockResolvedValue({
      ok: true,
      value: { attempts: [{ tenantId: 'dana', status: 'ACCEPTED' }] },
    });
    mocks.load.mockResolvedValue(today(homesOf(building([{ ...late, reminded: all.today }]))));
    await pressButton('Send');
    // Said once as news, and then where the button was.
    await waitFor(() => expect(screen.getAllByText('Reminder sent')).toHaveLength(2));
    expect(mocks.preview).toHaveBeenCalledExactlyOnceWith('l-2b', 'EMAIL', {
      recipients: [
        {
          tenantId: 'dana',
          subject: 'Rent for December',
          body: 'Hi Dana, $997.50 is still open. (EMAIL) Thank you!',
        },
      ],
    });
    expect(mocks.dispatch).toHaveBeenCalledExactlyOnceWith('p1', expect.any(String), false);
    // Nobody is reminded twice on a day.
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Send reminder' })).toBeNull());
  });

  it('says so when nobody can be reached', async () => {
    const nobody = { ...choice, EMAIL: { ...choice.EMAIL, recipients: [] } };
    mocks.open.mockResolvedValue(opened({ lease: nobody }));
    show('/properties?home=2b&form=reminder');
    await screen.findByText('None of the tenants can be reached by email or text.');
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
  });
});

describe('what is broken in none of the homes', () => {
  const boiler = repair('boiler', { title: 'Boiler leaks', urgent: true });
  const own = homesOf(building([], { ...floors, repairs: [boiler] }));
  const WHOLE = 'Maple Court · Whole building';
  const labels = (name = 'Maple Court') =>
    within(screen.getByRole('region', { name }))
      .getAllByRole('link')
      .flatMap((link) => link.getAttribute('aria-label') ?? []);
  const options = (name: string) =>
    within(screen.getByRole('combobox', { name }))
      .getAllByRole('option')
      .map((option) => option.textContent);

  it('stands under them, as wide as the building, where repairs are looked at', async () => {
    show('/properties', own);
    expect(labels()).toHaveLength(4);
    await userEvent.click(screen.getByRole('button', { name: 'Repairs' }));
    expect(labels()).toHaveLength(5);
    expect(labels().at(-1)).toBe(`${WHOLE}, 1 open`);
    const wide = tile(/Whole building/);
    expect(wide.textContent).toBe('Whole buildingBoiler leaks');
    expect(wide.getAttribute('data-mark')).toBe('late');
    // The homes fill two rows.
    expect(wide.parentElement!.style.gridRow).toBe('3');
    expect(screen.getByText('3 open')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^2\s*Urgent/ })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /^1\s*Open/ }));
    expect(tile(/Whole building/).className).toMatch(/off/);
    await userEvent.click(screen.getByRole('button', { name: /^2\s*Urgent/ }));
    expect(tile(/Whole building/).className).not.toMatch(/off/);
  });

  it('is a row of the list, which says more about repairs then', async () => {
    show('/properties?view=list', own);
    const heads = () => screen.getAllByRole('columnheader').map(({ textContent }) => textContent);
    const rows = () =>
      screen
        .getAllByRole('row')
        .slice(1)
        .map((row) => [...row.children].map(({ textContent }) => textContent));
    expect(heads()).not.toContain('Repairs');
    expect(rows()).toHaveLength(4);
    await userEvent.click(screen.getByRole('button', { name: 'Repairs' }));
    expect(heads().at(-1)).toBe('Repairs');
    expect(rows().map(([name, who, ...others]) => [name, who, others.at(-1)])).toEqual([
      [WHOLE, '', '1 open'],
      ['Maple Court 1A', 'Kim Lee', '1 open'],
      ['Maple Court 1B', '', ''],
      ['Maple Court 2A', 'Alex Rivera', '1 open'],
      ['Maple Court 2B', 'Dana Das', ''],
    ]);
    // It has neither a rent nor a lease.
    expect(rows()[0].slice(1, -1).join('')).toBe('');
    await userEvent.click(screen.getByRole('button', { name: /^2\s*Urgent/ }));
    expect(rows().map(([name]) => name)).toEqual([WHOLE, 'Maple Court 1A']);
    await userEvent.click(within(screen.getByRole('table')).getByRole('link', { name: WHOLE }));
    expect(panel(WHOLE).getByText('Boiler leaks')).toBeTruthy();
    // A building where nothing is broken but in its homes has none.
    cleanup();
    show('/properties?view=list&look=repairs', all);
    expect(rows().map(([name]) => name)).toEqual([
      ...['Maple Court 1A', 'Maple Court 1B', 'Maple Court 2A', 'Maple Court 2B'],
    ]);
  });

  it('opens beside them, where somebody gets it', async () => {
    show('/properties?look=repairs', own);
    await userEvent.click(tile(/Whole building/));
    expect(address()).toBe('/properties?look=repairs&home=maple');
    expect(tile(/Whole building/).getAttribute('aria-current')).toBe('true');
    const box = panel(WHOLE);
    expect(box.getByRole('heading', { name: 'Maple Court' })).toBeTruthy();
    expect(buttons(box).slice(1, 4)).toEqual(['Assign', 'New', 'Boiler leaksUrgent']);
    expect(
      within(box.getByText('Details').closest('ul')!)
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['Details', '/properties/maple'],
      ['All repairs', '/properties/maple/maintenance'],
      ['Photos', '/properties/maple/media'],
    ]);
    await userEvent.click(box.getByRole('button', { name: 'Assign' }));
    expect((box.getByRole('radio', { name: 'Booked' }) as HTMLInputElement).checked).toBe(true);
    expect((box.getByRole('textbox', { name: 'What' }) as HTMLInputElement).value).toBe(
      'Boiler leaks',
    );
    mocks.repair.mockResolvedValue({ saved: true, requestId: 'boiler' });
    await pressButton('Save repair');
    await screen.findByText('Repair saved');
    expect(mocks.repair).toHaveBeenCalledExactlyOnceWith(
      { requestId: 'boiler' },
      expect.any(FormData),
    );
    expect(screen.getByRole('link', { name: 'View' }).getAttribute('href')).toBe(
      '/maintenance/boiler/edit?returnTo=%2Fproperties%3Fhome%3Dmaple',
    );
    expect(mocks.load).toHaveBeenCalledOnce();
  });

  it('is closed with Back like a home, and one in its place is no other step', async () => {
    show('/properties?look=repairs', own);
    const { length } = window.history;
    await userEvent.click(tile(/Whole building/));
    expect(window.history.length).toBe(length + 1);
    await userEvent.click(tile(/2A/));
    expect(address()).toBe('/properties?look=repairs&home=2a');
    expect(window.history.length).toBe(length + 1);
  });

  it('is to be assigned as long as nobody comes for it', () => {
    const next = (over: Partial<OpenRepair>) => {
      cleanup();
      const repairs = [repair('boiler', over)];
      show('/properties?home=maple', homesOf(building([], { ...floors, repairs })));
      return buttons(panel(WHOLE))[1];
    };
    expect(next({})).toBe('Assign');
    expect(next({ bookedFor: '2027-01-05' })).toBe('New repair');
    expect(next({ status: 'ASSIGNED' })).toBe('New repair');
  });

  it('can have been told of by anybody there once, by name', async () => {
    const dana = home('3a', { people: late.people });
    show('/properties?home=maple', homesOf(building([late, dana, paid])));
    await userEvent.click(panel(WHOLE).getByRole('button', { name: 'New repair' }));
    expect(options('Reported by')).toEqual(['Manager', 'Alex Rivera', 'Dana Das']);
  });

  it('is added like one of a home, and anybody who lives there can have told of it', async () => {
    show('/properties?add=repair');
    const box = panel('Repair');
    const choices = () =>
      within(box.getByRole('list'))
        .getAllByRole('button')
        .map(({ textContent }) => textContent);
    expect(choices()).toHaveLength(5);
    expect(choices()[0]).toBe('Maple CourtWhole building');
    await userEvent.type(box.getByRole('searchbox'), 'whole{Enter}');
    expect(address()).toBe('/properties?home=maple');
    expect(options('Reported by')).toEqual(['Manager', 'Alex Rivera', 'Dana Das', 'Kim Lee']);
    await userEvent.type(screen.getByRole('textbox', { name: 'What' }), 'Hall light out');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Reported by' }), 'dana');
    mocks.repair.mockResolvedValue({ saved: true, requestId: 'r9' });
    await pressButton('Save repair');
    await screen.findByText('Repair recorded');
    expect(mocks.repair).toHaveBeenCalledExactlyOnceWith(
      { propertyId: 'maple' },
      expect.any(FormData),
    );
    expect(sent(mocks.repair)).toMatchObject({ title: 'Hall light out', tenantId: 'dana' });
    expect(panel(WHOLE).getByText('None open')).toBeTruthy();
    expect(panel(WHOLE).getByRole('button', { name: 'New repair' })).toBeTruthy();
  });

  it('says of a building what is urgent there while one is chosen', () => {
    show('/properties?add=repair', own);
    expect(panel('Repair').getByRole('button', { name: /^Maple Court/ }).textContent).toBe(
      'Maple CourtWhole buildingUrgent',
    );
  });

  it('is nothing for a house, which is no more than its home', () => {
    const elm = { id: 'elm', name: '18 Elm Street', whole: false };
    const house = homesOf(building([home('e1', { no: '', name: '18 Elm Street' })], elm));
    show('/properties?add=repair', house);
    expect(within(panel('Repair').getByRole('list')).getAllByRole('button')).toHaveLength(1);
    cleanup();
    show('/properties?home=elm', house);
    noPanel();
  });

  it('can be all there is of a building without a home', async () => {
    const wrong = site({ id: 'wrong', name: 'Wrong Way', repairs: [boiler] });
    show('/properties?look=repairs', { ...all, bare: [wrong] });
    expect(labels('Wrong Way')).toEqual([
      'Add unit to Wrong Way',
      'Wrong Way · Whole building, 1 open',
    ]);
    await userEvent.click(tile(/Wrong Way · Whole building/));
    const box = panel('Wrong Way · Whole building');
    await userEvent.click(box.getByRole('button', { name: 'New' }));
    // Nobody lives there who could have told of it.
    expect(box.getByLabelText('Reported')).toBeTruthy();
    expect(box.queryByRole('combobox', { name: 'Reported by' })).toBeNull();
  });

  it('stays with whoever does repairs', () => {
    show('/properties?home=maple', own, { role: 'HELPER', areas: ['LEASING', 'MONEY'] });
    noPanel();
    cleanup();
    show('/properties?home=maple', own, { role: 'HELPER', areas: ['REPAIRS'] });
    expect(panel(WHOLE).getByText('Boiler leaks')).toBeTruthy();
    // What they look at is repairs from the start.
    expect(labels().at(-1)).toBe(`${WHOLE}, 1 open`);
  });
});

describe('Add and Find', () => {
  /** What a link of theirs asks the page. False: it opened what is meant itself. */
  const go = (href: string) => {
    let leaves = true;
    act(() => {
      leaves = follow(new MouseEvent('click') as never, href);
    });
    return leaves;
  };

  it('ask which home a payment is for, those that are late first', async () => {
    show();
    expect(go('/properties?add=payment')).toBe(false);
    const box = panel('Payment');
    const names = () =>
      box
        .getAllByRole('button')
        .map(({ textContent }) => textContent!)
        .filter((text) => /\d[AB]/.test(text));
    // Nobody lives in 1B.
    expect(names().map((text) => /\d[AB]/.exec(text)![0])).toEqual(['2B', '1A', '2A']);
    const field = box.getByRole('searchbox', { name: 'Home or tenant' });
    await userEvent.type(field, 'kim');
    expect(names()).toHaveLength(1);
    await userEvent.type(field, '{Enter}');
    expect(address()).toBe('/properties?home=1a');
    expect(panel('Maple Court 1A').getByRole('textbox', { name: 'Amount' })).toBeTruthy();
  });

  it('open what is meant without leaving the page', async () => {
    show('/properties?home=2a');
    expect(go('/properties?home=2b&form=payment')).toBe(false);
    expect(panel('Maple Court 2B').getByRole('textbox', { name: 'Amount' })).toBeTruthy();
    expect(address()).toBe('/properties?home=2b');
    // Somewhere else is somewhere else.
    expect(go('/tenants/dana')).toBe(true);
    expect(go('/properties')).toBe(true);
    expect(address()).toBe('/properties?home=2b');
  });

  it('ask which vacant home new tenants have', async () => {
    const starts = { id: 'l2', from: '2027-01-04', who: 'Mia Chen' };
    const some = homesOf(building([empty, vacant('3a', { starts }), paid, vacant('3b')]));
    show('/properties?add=tenants', some);
    const box = panel('Tenant');
    const homes = () =>
      within(box.getByRole('list'))
        .queryAllByRole('button')
        .map(({ textContent }) => textContent);
    expect(homes()).toEqual(['1BMaple Court 1B$1,850 a month', '3BMaple Court 3B$1,850 a month']);
    await userEvent.type(box.getByRole('searchbox', { name: 'Vacant home' }), '3b{Enter}');
    expect(address()).toBe('/properties?home=3b');
    expect(panel('Maple Court 3B').getByRole('textbox', { name: 'Name' })).toBeTruthy();
    cleanup();

    show('/properties?add=tenants', homesOf(building([paid])));
    expect(panel('Tenant').getByRole('status').textContent).toBe('No vacant homes');
    expect(panel('Tenant').getByRole('link', { name: 'Add a home' }).getAttribute('href')).toBe(
      '/properties/new',
    );
  });

  it('ask whose signed lease is uploaded, and open the form for it', async () => {
    mocks.papers.mockResolvedValue({ current: null, next: null, draft: null, terms: null });
    show('/properties?add=lease', homesOf(building([empty, paid])));
    const box = panel('Upload lease');
    expect(
      within(box.getByRole('list'))
        .getAllByRole('button')
        .map(({ textContent }) => textContent),
    ).toEqual(['1BVacantMaple Court 1B', '2AAlex RiveraMaple Court 2A']);
    await userEvent.click(box.getByRole('button', { name: /1B/ }));
    expect(address()).toBe('/properties?home=1b');
    expect(await panel('Maple Court 1B').findByLabelText('Upload lease')).toBeTruthy();
    expect(mocks.papers).toHaveBeenCalledWith('1b');
  });

  it('offer every home for a repair, and say when there is none of that name', async () => {
    show('/properties?add=repair');
    const box = panel('Repair');
    await userEvent.type(box.getByRole('searchbox'), '1b');
    expect(box.getByRole('button', { name: /1B/ })).toBeTruthy();
    await userEvent.type(box.getByRole('searchbox'), 'x');
    expect(box.getByRole('status').textContent).toBe('Nothing found');
  });
});

describe('for a helper', () => {
  const helper = (...areas: Area[]): Member => ({ role: 'HELPER', areas });
  /** What the panel has below the name of the home. */
  const sections = (name: string) =>
    panel(name)
      .getAllByRole('heading', { level: 2 })
      .slice(1)
      .map((heading) => heading.textContent);
  const more = (name: string) =>
    within(panel(name).getByText('Details').closest('ul')!)
      .getAllByRole('link')
      .map((link) => link.textContent);
  const looks = () =>
    within(screen.queryByRole('group', { name: 'Show' }) ?? document.createElement('i'))
      .queryAllByRole('button')
      .map((button) => button.textContent);
  /** Kim leaves, and it is said who comes next. */
  const leaving = home('1a', {
    lease: {
      ...ending.lease!,
      leaves: '2027-01-10',
      next: { id: 'l3', from: '2027-01-15', to: '2028-01-14', same: false, who: 'Mia Chen' },
    },
    repairs: [repair('heat', { title: 'No heat', urgent: true })],
  });
  const homes = homesOf(building([leaving, late, empty]));

  it('who does repairs, homes are about their repairs', async () => {
    show('/properties?home=1a', homes, helper('REPAIRS'));
    expect(looks()).toEqual([]);
    expect(tile(/1A/).getAttribute('data-mark')).toBe('late');
    expect(tile(/2B/).getAttribute('aria-label')).toBe('Maple Court 2B, Dana Das, No repairs');
    expect(document.body.textContent).not.toMatch(/\$\d/);
    const one = 'Maple Court 1A';
    expect(buttons(panel(one)).slice(1, 3)).toEqual(['Assign', 'New']);
    expect(sections(one)).toEqual(['Moves', 'Repairs', 'Notes']);
    expect(more(one)).toEqual(['Details', 'All repairs', 'Photos']);
    // Who lives there and how to reach them, without the page about them.
    expect(panel(one).getByRole('link', { name: 'Call Alex Rivera' })).toBeTruthy();
    expect(panel(one).queryByRole('link', { name: 'Alex Rivera' })).toBeNull();
    expect(panel(one).queryByRole('link', { name: /^Message/ })).toBeNull();
    for (const name of ['Email', 'Email Alex Rivera'])
      expect(panel(one).getByRole('link', { name }).getAttribute('href')).toBe(
        'mailto:alex@example.com',
      );
    // Nobody lives here, and it can still need a repair.
    await userEvent.click(tile(/1B/));
    expect(buttons(panel('Maple Court 1B')).slice(1, 2)).toEqual(['New repair']);
    expect(sections('Maple Court 1B')).toEqual(['Repairs', 'Notes']);
  });

  it('who keeps the books, homes are about the rent', async () => {
    show('/properties?home=2b', homes, helper('MONEY'));
    expect(looks()).toEqual([]);
    const one = 'Maple Court 2B';
    expect(buttons(panel(one)).slice(1, 3)).toEqual(['Record payment', 'Send reminder']);
    expect(sections(one)).toEqual(['Rent', 'Costs', 'Notes']);
    expect(more(one)).toEqual(['Details', 'Payments', 'Photos']);
    expect(document.body.textContent).not.toMatch(/No heat|applicant/i);
    await userEvent.click(tile(/1B/));
    // Nothing to be done about it: the way to its page stands there by itself, and not in a menu.
    expect(sections('Maple Court 1B')).toEqual(['Asking rent', 'Costs', 'Notes']);
    const [details, ...others] = panel('Maple Court 1B').getAllByRole('link');
    expect(details.textContent).toBe('Details');
    expect(details.getAttribute('href')).toMatch(/^\/properties\/\w+\?unit=1b$/);
    expect(others).toEqual([]);
    expect(panel('Maple Court 1B').queryByLabelText(/^More about/)).toBeNull();
  });

  it('who finds tenants, homes are about the leases', async () => {
    show('/properties?home=1b', homes, helper('LEASING'));
    expect(looks()).toEqual([]);
    expect(buttons(panel('Maple Court 1B')).slice(1, 3)).toEqual(['Add tenants', 'Upload lease']);
    expect(panel('Maple Court 1B').getByRole('link', { name: 'Open in Leasing' })).toBeTruthy();
    await userEvent.click(tile(/2B/));
    const one = 'Maple Court 2B';
    expect(panel(one).getByRole('link', { name: 'Dana Das' }).getAttribute('href')).toBe(
      '/tenants/dana',
    );
    expect(panel(one).getByRole('link', { name: 'Message Dana Das' }).getAttribute('href')).toBe(
      '/inbox?with=dana',
    );
    expect(sections(one)).toEqual(['Rent', 'Lease', 'Notes']);
    expect(more(one)).toEqual(['Details', 'All leases', 'Moving out', 'Photos']);
    expect(panel(one).getByRole('button', { name: 'Upload lease' })).toBeTruthy();
    // What it rents for, and not how the rent stands.
    expect(panel(one).getByText('$1,850 a month')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/late|997/i);
  });

  it('with two kinds of work, homes can be looked at for both', async () => {
    show('/properties', homes, helper('REPAIRS', 'LEASING'));
    expect(looks()).toEqual(['Leases', 'Repairs']);
    await userEvent.click(screen.getByRole('button', { name: 'Repairs' }));
    expect(address()).toBe('/properties?look=repairs');
    await userEvent.click(screen.getByRole('button', { name: 'Leases' }));
    expect(address()).toBe('/properties');
  });

  it.each([
    ['/properties?home=2b&form=payment', 'REPAIRS', 'Amount'],
    ['/properties?home=2b&form=repair', 'MONEY', 'What'],
    ['/properties?home=1b&form=tenants', 'MONEY', 'Name'],
    ['/properties?home=1b&form=lease', 'REPAIRS', 'Name'],
  ] as const)('a link to %s opens the home alone', (link, area, field) => {
    show(link, homes, helper(area));
    const [, id] = /home=(\w+)/.exec(link)!;
    const box = panel(`Maple Court ${id.toUpperCase()}`);
    expect(box.queryByRole('textbox', { name: new RegExp(`^${field}`) })).toBeNull();
    expect(box.getByText('Details')).toBeTruthy();
  });

  it.each([
    ['payment', 'REPAIRS'],
    ['repair', 'LEASING'],
    ['tenants', 'MONEY'],
    ['lease', 'MONEY'],
  ] as const)('there is no %s to add with only %s', (adding, area) => {
    show(`/properties?add=${adding}`, homes, helper(area));
    noPanel();
  });

  it('there is no home to add where there is none', () => {
    render(<NoHomes who={helper('REPAIRS', 'LEASING', 'MONEY')} archived={2} />);
    expect(screen.getByRole('heading', { name: 'No homes' })).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
    cleanup();
    // Those that were put away can be found from here.
    render(<NoHomes who={{ role: 'MANAGER' }} archived={2} />);
    expect(screen.getByRole('heading', { name: 'No homes' })).toBeTruthy();
    expect(
      screen.getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['Add a home', '/properties/new'],
      ['Archived', '/properties/archived'],
    ]);
    cleanup();
    render(<NoHomes who={{ role: 'MANAGER' }} />);
    expect(screen.getByRole('heading', { name: 'No homes yet' })).toBeTruthy();
    expect(screen.getAllByRole('link')).toHaveLength(1);
    cleanup();
    render(<NoHomes who={{ role: 'MANAGER' }} />);
    expect(screen.getByRole('link', { name: 'Add a home' }).getAttribute('href')).toBe(
      '/properties/new',
    );
  });
});
