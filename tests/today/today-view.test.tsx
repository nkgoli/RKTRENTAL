// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  repair: vi.fn(),
  pay: vi.fn(),
  add: vi.fn(),
  tell: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('@/app/(manager)/properties/home-actions', () => ({
  loadTodayAction: mocks.load,
  saveRepairAction: mocks.repair,
  addTenantsAction: mocks.add,
}));
vi.mock('@/app/(manager)/payments/actions', () => ({ savePaymentAction: mocks.pay }));
vi.mock('@/app/(manager)/notifications/actions', () => ({
  openReminder: () => new Promise(() => {}),
  previewReminder: vi.fn(),
  dispatchReminder: vi.fn(),
}));

import { follow } from '@/components/shell/go';
import { MemberContext } from '@/components/shell/member';
import { WaitingContext } from '@/components/shell/waiting';
import { TodayView } from '@/components/today/TodayView';
import { ToastProvider } from '@/components/ui';
import type { Area, Member } from '@/lib/auth/areas';
import { homesFor } from '@/lib/homes/seen';
import type { Today } from '@/lib/today/tasks';
import { pressButton } from '../press';
import {
  building,
  home,
  homesOf,
  message,
  repair,
  today,
  TODAY,
  until,
  vacant,
} from '../homes/sample';

const late = home('2b', {
  state: 'late',
  openCents: 99_750,
  owesCents: 99_750,
  gotCents: 85_250,
  lateSince: '2026-12-05',
});
const heat = home('1a', {
  repairs: [repair('heat', { title: 'No heat', urgent: true, since: TODAY })],
});
const ending = home('2a', until('2026-12-31'));
const empty = vacant('1b', { applicants: 5, applied: '2026-12-23' });
const all = today(homesOf(building([heat, empty, ending, late])));

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ now: new Date(`${TODAY}T12:00:00`), toFake: ['Date'] });
  window.history.replaceState(null, '', '/dashboard');
  window.matchMedia = vi.fn(() => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
  mocks.load.mockResolvedValue(all);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const show = (given: Today = all) =>
  render(
    <MemberContext.Provider value={given.who}>
      <ToastProvider>
        <WaitingContext.Provider value={mocks.tell}>
          <TodayView today={given} vendors={['Keyline Services']} email />
        </WaitingContext.Provider>
      </ToastProvider>
    </MemberContext.Provider>,
  );
const address = () => window.location.pathname + window.location.search;
const group = (name: string) => within(screen.getByRole('region', { name }));
const rows = (name: string) =>
  group(name)
    .getAllByRole('listitem')
    .map((row) => [...row.children].map(({ textContent }) => textContent));
const panel = (name: string) => within(screen.getByRole('complementary', { name }));

describe('Today', () => {
  it('has what waits, what comes up, and how the month stands', () => {
    show();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Thursday, December 24');
    expect(rows('Now')).toEqual([
      ['1ANo heatMaple Court · Alex Rivera', 'Today', 'Assign'],
      ['2B$997.50 lateMaple Court · Alex Rivera', '19 days', 'Remind'],
      ['1B5 applicantsMaple Court · $1,850 a month', 'Yesterday', 'Compare'],
    ]);
    expect(rows('Coming up')).toEqual([
      ['2ALease endsMaple Court · Alex Rivera', 'Thu, Dec 31', 'Renew'],
    ]);
    const sums = panel('December rent');
    expect(sums.getByText('of $5,550').parentElement?.textContent).toBe('$4,553of $5,550');
    expect(sums.getAllByRole('listitem').map(({ textContent }) => textContent)).toEqual([
      '2Paid$4,553',
      '0On its way$0',
      '1Late$998',
      '1Vacant',
      '1End by February',
      '0End by May',
      '1Urgent',
      '0Open',
    ]);
    expect(sums.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/properties',
      '/properties?only=paid',
      '/properties?only=way',
      '/properties?only=late',
      '/properties?only=vacant',
      '/properties?look=leases&only=ends',
      '/properties?look=leases&only=soon',
      '/properties?look=repairs&only=urgent',
      '/properties?look=repairs&only=open',
    ]);
    expect(mocks.tell).toHaveBeenLastCalledWith(3);
  });

  it('has the day it is for whoever reads it, also once it is another in UTC', () => {
    vi.setSystemTime('2026-12-25T02:00:00Z');
    show();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Thursday, December 24');
  });

  it('says what each button is about', () => {
    show();
    const now = group('Now');
    expect(now.getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual([
      'Assign: Maple Court 1A',
      'Remind: Maple Court 2B',
    ]);
    expect(now.getByRole('link', { name: 'Compare: Maple Court 1B' }).getAttribute('href')).toBe(
      '/leasing?home=1b',
    );
  });

  it('opens a home in the place of the sums, looked at for what waits there', async () => {
    show();
    await userEvent.click(screen.getByRole('link', { name: /^1A/ }));
    expect(address()).toBe('/dashboard?home=1a&look=repairs');
    expect(panel('Maple Court 1A').getByText('1 open')).toBeTruthy();
    expect(screen.queryByRole('complementary', { name: 'December rent' })).toBeNull();
    await userEvent.click(screen.getByRole('link', { name: /^2B/ }));
    expect(address()).toBe('/dashboard?home=2b');
    await userEvent.click(panel('Maple Court 2B').getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(address()).toBe('/dashboard'));
    expect(screen.getByRole('complementary', { name: 'December rent' })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('link', { name: /^2B/ }));
  });

  it('keeps what was done where it was, and counts it no more', async () => {
    show();
    await pressButton('Assign: Maple Court 1A');
    const form = panel('Maple Court 1A');
    expect(form.getByRole('radio', { name: 'Booked' })).toHaveProperty('checked', true);
    mocks.repair.mockResolvedValue({ saved: true, requestId: 'heat' });
    const booked = repair('heat', {
      title: 'No heat',
      urgent: true,
      status: 'ASSIGNED',
      vendor: 'Keyline Services',
      bookedFor: '2026-12-28',
    });
    mocks.load.mockResolvedValue(
      today(homesOf(building([{ ...heat, repairs: [booked] }, empty, ending, late]))),
    );
    await pressButton('Save repair');
    await waitFor(() =>
      expect(rows('Now')[0]).toEqual(['1ANo heatMaple Court · Alex Rivera', '', 'Assigned']),
    );
    expect(rows('Coming up')[0]).toEqual([
      '1ANo heatMaple Court · Keyline Services',
      'Mon, Dec 28',
      '',
    ]);
    expect(mocks.tell).toHaveBeenLastCalledWith(2);
  });

  it('has what is broken in none of the homes, and opens it as one of them', async () => {
    const boiler = repair('boiler', { title: 'Boiler leaks', urgent: true, since: TODAY });
    show(today(homesOf(building([heat, late], { repairs: [boiler] }))));
    expect(rows('Now').slice(0, 2)).toEqual([
      ['Boiler leaksMaple Court · Whole building', 'Today', 'Assign'],
      ['1ANo heatMaple Court · Alex Rivera', 'Today', 'Assign'],
    ]);
    const row = () => screen.getByRole('link', { name: /^Boiler leaks/ });
    expect(row().getAttribute('href')).toBe('/dashboard?home=maple&look=repairs');
    await userEvent.click(row());
    expect(address()).toBe('/dashboard?home=maple&look=repairs');
    expect(row().getAttribute('aria-current')).toBe('true');
    const whole = 'Maple Court · Whole building';
    expect(panel(whole).getByText('1 open')).toBeTruthy();
    await userEvent.click(panel(whole).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(document.activeElement).toBe(row()));
    await pressButton(`Assign: ${whole}`);
    expect(panel(whole).getByRole('radio', { name: 'Booked' })).toHaveProperty('checked', true);
    expect(panel(whole).getByRole('textbox', { name: 'What' })).toHaveProperty(
      'value',
      'Boiler leaks',
    );
  });

  it('opens what Add and Find lead to right here', async () => {
    show();
    act(() => {
      follow(new MouseEvent('click') as never, '/properties?add=payment');
    });
    expect(address()).toBe('/dashboard?add=payment');
    await userEvent.click(panel('Payment').getByRole('button', { name: /2B/ }));
    expect(address()).toBe('/dashboard?home=2b');
    expect(panel('Maple Court 2B').getByRole('textbox', { name: /Amount/ })).toBeTruthy();
  });

  it('is brief about a lot, and shows all of it when asked', async () => {
    const many = Array.from({ length: 14 }, (_, n) => ({ ...late, id: `h${n}`, no: `${n + 1}` }));
    show(today(homesOf(building(many))));
    expect(rows('Now')).toHaveLength(12);
    await userEvent.click(screen.getByRole('button', { name: '2 more' }));
    expect(rows('Now')).toHaveLength(14);
    expect(screen.queryByRole('button', { name: /more$/ })).toBeNull();
    expect(mocks.tell).toHaveBeenLastCalledWith(14);
    cleanup();
    // One more is no longer than the button that would hide it.
    show(today(homesOf(building(many.slice(0, 13)))));
    expect(rows('Now')).toHaveLength(13);
  });

  it('says when nothing waits, and leaves out what isn’t there', () => {
    show(today(homesOf(building([home('1a')]))));
    expect(group('Now').getByText('All done')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Coming up' })).toBeNull();
  });

  it('has no picture of more homes than one can tell apart', () => {
    show(today(homesOf(building(Array.from({ length: 201 }, (_, n) => home(`h${n}`))))));
    expect(screen.queryByRole('link', { name: 'All homes' })).toBeNull();
    expect(panel('December rent').getByText('201')).toBeTruthy();
  });

  it('begins with the first steps, which stay until they are both done', async () => {
    const start = (homes: ReturnType<typeof homesOf>): Today => ({
      ...today(homes),
      starting: true,
    });
    const ways = () =>
      group('First steps')
        .queryAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')]);
    show(start(homesOf()));
    expect(rows('First steps')).toEqual([['Your first home', 'Add a home'], ['Your tenants']]);
    expect(ways()).toEqual([['Add a home', '/properties/new?returnTo=/dashboard']]);
    // There is nothing else on the page yet: no list of nothing, no rent of $0.
    expect(screen.queryByRole('region', { name: 'Now' })).toBeNull();
    expect(screen.queryByRole('complementary')).toBeNull();
    cleanup();

    show(start(homesOf(building([vacant('1b')]))));
    expect(rows('First steps')).toEqual([
      ['Your first home', 'Done'],
      ['Your tenants', 'Add signed leaseWrite lease'],
    ]);
    expect(ways()).toEqual([
      ['Add signed lease', '/properties?home=1b&form=tenants'],
      ['Write lease', '/leases/new?unit=1b'],
    ]);
    expect(screen.queryByRole('complementary')).toBeNull();
    // The form opens beside the list.
    await userEvent.click(group('First steps').getByRole('link', { name: 'Add signed lease' }));
    expect(address()).toBe('/dashboard?home=1b');
    const name = panel('Maple Court 1B').getByRole('textbox', { name: 'Name' });
    await userEvent.type(name, 'Dana Whitfield');
    mocks.add.mockResolvedValue({ saved: true, leaseId: 'new', emails: [] });
    mocks.load.mockResolvedValue(today(homesOf(building([home('1b')]))));
    await userEvent.click(screen.getByRole('button', { name: 'Save tenant' }));
    await waitFor(() =>
      expect(rows('First steps')).toEqual([
        ['Your first home', 'Done'],
        ['Your tenants', 'Done'],
      ]),
    );
    cleanup();
    window.history.replaceState(null, '', '/dashboard');

    // With several homes it has to be said which one is meant.
    show(start(homesOf(building([vacant('1a'), vacant('1b')]))));
    expect(ways()).toEqual([
      ['Add signed lease', '/properties?add=tenants'],
      ['Write lease', '/leases/new'],
    ]);
  });

  it('goes on to online payments, where the server can take them', () => {
    const start = (homes: ReturnType<typeof homesOf>, online: Today['online']) => {
      cleanup();
      show({ ...today(homes), starting: true, online });
      return rows('First steps').at(-1);
    };
    const house = homesOf(building([vacant('1b')]));
    const step = (name: string) =>
      group('First steps').getByRole('link', { name }).getAttribute('href');
    // First a home, then what it costs to live there.
    expect(start(homesOf(), { step: 'new', due: null })).toEqual(['Online payments']);
    expect(start(house, { step: 'new', due: null })).toEqual(['Online payments', 'Set up']);
    expect(step('Set up')).toBe('/payments/settings');
    expect(start(house, { step: 'details', due: null })).toEqual(['Online payments', 'Continue']);
    expect(step('Continue')).toBe('/payments/online');
    // It is said once.
    expect(screen.queryByText('Stripe needs your details')).toBeNull();
    expect(start(house, { step: 'done', due: null })).toEqual(['Online payments', 'Done']);
  });

  it('says what keeps rent from coming in, and by when', () => {
    show({ ...all, online: { step: 'details', due: '2027-01-15' } });
    expect(rows('Now').at(-1)).toEqual([
      'Stripe needs your detailsOnline payments · By Jan 15',
      '',
      'Open',
    ]);
    expect(
      screen.getByRole('link', { name: 'Open: Stripe needs your details' }).getAttribute('href'),
    ).toBe('/payments/settings');
    for (const step of ['new', 'done'] as const) {
      cleanup();
      show({ ...all, online: { step, due: null } });
      expect(screen.queryByText('Stripe needs your details')).toBeNull();
    }
  });

  it('says who wrote, and leads to the answer', () => {
    const wrote = message({ members: 'kim', names: ['Kim Lee'], by: 'Kim Lee' });
    show({ ...all, messages: [wrote] });
    expect(rows('Now')[2]).toEqual([
      '1AMessage from Kim LeeMaple Court · When does the painter come?',
      'Yesterday',
      'Reply',
    ]);
    const reply = screen.getByRole('link', { name: 'Reply: Maple Court 1A' });
    expect(reply.getAttribute('href')).toBe('/inbox?with=kim');
    cleanup();
    show({ ...all, messages: [wrote, message({ members: 'dana', by: 'Dana Das' })] });
    expect(rows('Now')[2]).toEqual(['New messagesKim Lee · Dana Das', 'Yesterday', 'Read']);
    const read = screen.getByRole('link', { name: 'Read: New messages' });
    expect(read.getAttribute('href')).toBe('/inbox');
  });

  it('says what keeps emails from going out', () => {
    show({ ...all, trouble: 'The last email failed.' });
    expect(rows('Now').at(-1)).toEqual(['The last email failed.Automatic emails', '', 'Open']);
    expect(
      screen.getByRole('link', { name: 'Open: The last email failed.' }).getAttribute('href'),
    ).toBe('/notifications/automatic');
  });

  it('is loaded again for whoever comes back to it after a while', async () => {
    show();
    const comeBack = async (minutes: number) => {
      vi.setSystemTime(Date.now() + minutes * 60_000);
      await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    };
    await comeBack(4);
    expect(mocks.load).not.toHaveBeenCalled();
    mocks.load.mockRejectedValueOnce(new Error('offline'));
    await comeBack(2);
    expect(mocks.load).toHaveBeenCalledOnce();
    expect(rows('Now')).toHaveLength(3);
    mocks.load.mockResolvedValue(today(homesOf(building([home('1a')]))));
    await comeBack(6);
    expect(mocks.tell).toHaveBeenLastCalledWith(0);
  });
});

describe('Today, for a helper', () => {
  const showTo = (...areas: Area[]) => {
    const who = { role: 'HELPER', areas };
    const theirs = today(homesFor(who, all.homes), { who });
    mocks.load.mockResolvedValue(theirs);
    return show(theirs);
  };
  const sums = () => {
    const box = within(screen.getByRole('complementary'));
    return {
      titles: box.getAllByRole('heading').map((heading) => heading.textContent),
      rows: box
        .getAllByRole('listitem')
        .map((row) => [row.textContent, within(row).getByRole('link').getAttribute('href')]),
    };
  };

  it('who does repairs, is what is broken', async () => {
    showTo('REPAIRS');
    expect(rows('Now')).toEqual([['1ANo heatMaple Court · Alex Rivera', 'Today', 'Assign']]);
    expect(screen.queryByRole('region', { name: 'Coming up' })).toBeNull();
    // What they look at first needs no name in the address.
    expect(sums()).toEqual({
      titles: ['Repairs'],
      rows: [
        ['1Urgent', '/properties?only=urgent'],
        ['0Open', '/properties?only=open'],
      ],
    });
    expect(document.body.textContent).not.toMatch(/\$|rent|lease|applicant/i);
    await userEvent.click(screen.getByRole('link', { name: /^1A/ }));
    expect(address()).toBe('/dashboard?home=1a');
    expect(panel('Maple Court 1A').getByText('1 open')).toBeTruthy();
  });

  it('who does repairs, has a picture with what is broken in all of a building', () => {
    const marks = (over = {}, who: Member = { role: 'HELPER', areas: ['REPAIRS'] }) => {
      cleanup();
      show(today(homesFor(who, homesOf(building([heat, empty], over))), { who }));
      const picture = screen.getByRole('link', { name: 'All homes' });
      return [...picture.querySelectorAll('i')].map((one) => [
        one.dataset.mark,
        one.style.gridRow,
        one.style.gridColumn,
      ]);
    };
    const theirs = [
      ['late', '1', '1'],
      ['vacant', '1', '2'],
    ];
    expect(marks()).toEqual(theirs);
    const own = { repairs: [repair('hall')] };
    expect(marks(own)).toEqual([...theirs, ['fix', '2', '1 / -1']]);
    // Where it is about the rent, there is none for a building.
    expect(marks(own, { role: 'MANAGER' })).toEqual([
      ['paid', '1', '1'],
      ['vacant', '1', '2'],
    ]);
  });

  it('who keeps the books, is the rent', () => {
    showTo('MONEY');
    expect(rows('Now')).toEqual([['2B$997.50 lateMaple Court · Alex Rivera', '19 days', 'Remind']]);
    expect(sums()).toEqual({
      titles: ['December rent'],
      rows: [
        ['2Paid$4,553', '/properties?only=paid'],
        ['0On its way$0', '/properties?only=way'],
        ['1Late$998', '/properties?only=late'],
        ['1Vacant', '/properties?only=vacant'],
      ],
    });
  });

  it('who finds tenants, is the leases and who applied', () => {
    showTo('LEASING');
    expect(rows('Now')).toEqual([
      ['1B5 applicantsMaple Court · $1,850 a month', 'Yesterday', 'Compare'],
    ]);
    expect(rows('Coming up')).toEqual([
      ['2ALease endsMaple Court · Alex Rivera', 'Thu, Dec 31', 'Renew'],
    ]);
    expect(sums()).toEqual({
      titles: ['Leases'],
      rows: [
        ['1End by February', '/properties?only=ends'],
        ['0End by May', '/properties?only=soon'],
      ],
    });
    expect(document.body.textContent).not.toMatch(/late|997|No heat/i);
  });

  it('with two kinds of work, is both, with the first of them on top', () => {
    showTo('REPAIRS', 'LEASING');
    expect(sums()).toEqual({
      titles: ['Leases', 'Repairs'],
      rows: [
        ['1End by February', '/properties?only=ends'],
        ['0End by May', '/properties?only=soon'],
        ['1Urgent', '/properties?look=repairs&only=urgent'],
        ['0Open', '/properties?look=repairs&only=open'],
      ],
    });
  });
});
