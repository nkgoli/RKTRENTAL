// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  page: vi.fn<() => Promise<unknown>>(),
  lease: vi.fn<(leaseId: string) => Promise<unknown>>(),
  remove: vi.fn<(id: string, tell: boolean) => Promise<unknown>>(),
  putBack: vi.fn<(id: string) => Promise<unknown>>(),
  tell: vi.fn<(id: string) => Promise<unknown>>(),
  send: vi.fn<(url: string, init: { body: FormData }) => Promise<unknown>>(),
}));
vi.mock('@/app/(manager)/leases/rules/actions', () => ({
  loadRulesAction: mocks.page,
  loadLeaseRulesAction: mocks.lease,
  removeRuleAction: mocks.remove,
  putBackRuleAction: mocks.putBack,
  tellRuleAction: mocks.tell,
}));

import { LeaseRulesCard } from '@/components/rules/LeaseRulesCard';
import { RulesView } from '@/components/rules/RulesView';
import { ToastProvider } from '@/components/ui';
import { localToday } from '@/lib/local-day';
import type { LeaseRules, Rule, RulePage, RulePlaces, Told } from '@/lib/rules/core';
import { browserParts } from '../lease-editor/fixture';
import { pressButton } from '../press';

const DAY = 86_400_000;
const day = (away: number) => localToday(new Date(Date.now() + away * DAY));
const told = (over: Partial<Told> = {}): Told => ({
  ...{ mail: 'none', missed: '', again: true, ever: false },
  ...over,
});
const rule = (over: Partial<Rule> = {}): Rule => ({
  ...{ id: 'quiet', title: 'Quiet hours', text: 'No loud music.', startsOn: day(12), files: [] },
  ...{ place: 'all', told: told() },
  ...over,
});
const file = (id: string, name: string, mimeType = 'application/pdf') => ({
  ...{ id, name, mimeType, sizeBytes: 2048 },
});
const places: RulePlaces = [
  {
    ...{ id: 'maple', name: 'Maple Court' },
    homes: [
      { leaseId: 'lease-a', name: 'Maple Court 1A', people: 'Kim Lee' },
      { leaseId: 'lease-b', name: 'Maple Court 2A', people: 'Alex Rivera' },
    ],
  },
  { id: 'elm', name: '18 Elm Street', homes: [] },
];
const page = (over: Partial<RulePage> = {}): RulePage => ({
  ...{ groups: [], places, removed: [], email: true, today: day(0) },
  ...over,
});
/** The page with these rules for everybody. */
const everywhere = (...rules: Rule[]) =>
  page({ groups: [{ place: 'all', name: 'All homes', people: '', rules }] });
const ofLease = (rules: Rule[], over: Partial<LeaseRules> = {}): LeaseRules => ({
  ...{ rules, places, email: true, today: day(0) },
  ...over,
});
const answer = (body: unknown) => ({ json: async () => body });

const show = (given: RulePage) =>
  render(
    <ToastProvider>
      <RulesView page={given} />
    </ToastProvider>,
  );
const showLease = (rules: LeaseRules, started = true) =>
  render(
    <ToastProvider>
      <LeaseRulesCard leaseId="lease-a" rules={rules} started={started} />
    </ToastProvider>,
  );
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const dialog = (name: string) => within(screen.getByRole('dialog', { name }));
const field = (name: string | RegExp) =>
  screen.getByLabelText<HTMLInputElement | HTMLSelectElement>(name, { selector: ':not(button)' });
const row = (title: string) => within(screen.getByRole('heading', { name: title }).closest('li')!);
/** What was sent to be saved, the last time. */
const sent = () => {
  const [url, { body }] = mocks.send.mock.calls.at(-1)!;
  expect(url).toBe('/api/house-rules');
  return (name: string) =>
    body.getAll(name).map((one) => (one instanceof File ? one.name : String(one)));
};
const scan = (name: string, bytes = 8) =>
  new File([new Uint8Array(bytes)], name, { type: 'application/pdf' });

beforeEach(() => {
  vi.resetAllMocks();
  browserParts();
  vi.stubGlobal('fetch', mocks.send);
  mocks.send.mockResolvedValue(answer({ saved: true, id: 'quiet', told: true }));
  for (const action of [mocks.remove, mocks.putBack, mocks.tell])
    action.mockResolvedValue({ saved: true });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('adding a rule', () => {
  it('starts with one that is ready, for all homes and in 30 days', async () => {
    const user = userEvent.setup();
    mocks.page.mockResolvedValue(everywhere(rule()));
    show(page());
    expect(screen.getByRole('region', { name: 'No house rules yet' })).toBeTruthy();
    await user.click(button('Quiet hours'));
    expect(field('Title').value).toBe('Quiet hours');
    expect(field('Rule').value).toBe('Keep noise down from 10 PM to 7 AM.');
    expect(field('From').value).toBe(day(30));
    await user.click(dialog('Add rule').getByRole('button', { name: 'Add rule' }));
    expect(await screen.findByText('Rule added')).toBeTruthy();
    const body = sent();
    expect([body('title'), body('place'), body('startsOn'), body('tell'), body('id')]).toEqual([
      ...[['Quiet hours'], ['all'], [day(30)], ['on'], []],
    ]);
    expect(body('key')[0]).toMatch(/^[\w-]{16,64}$/);
    // The page is as it is on the server now.
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(row('Quiet hours').getByText('No loud music.')).toBeTruthy();
  });

  it('leaves what somebody has written alone', async () => {
    const user = userEvent.setup();
    show(page());
    await user.click(button('Add rule'));
    const ready = () =>
      dialog('Add rule').getByRole<HTMLButtonElement>('button', { name: 'Trash' });
    await user.click(ready());
    expect(ready().getAttribute('aria-pressed')).toBe('true');
    // Another can still be picked instead, until one word of it is their own.
    await user.click(dialog('Add rule').getByRole('button', { name: 'Parking' }));
    expect(field('Title').value).toBe('Parking');
    await user.type(field('Rule'), ' Ask first.');
    expect(ready().disabled).toBe(true);
    expect(ready().getAttribute('aria-pressed')).toBe('false');
  });

  it('is for a building, a home or everybody', async () => {
    show(page());
    fireEvent.click(button('Add rule'));
    const choices = [...(field('Applies to') as HTMLSelectElement).options];
    expect(choices.map(({ value, text }) => [value, text])).toEqual([
      ['all', 'All homes'],
      ['building:maple', 'All of Maple Court'],
      ['lease:lease-a', 'Maple Court 1A · Kim Lee'],
      ['lease:lease-b', 'Maple Court 2A · Alex Rivera'],
      ['building:elm', '18 Elm Street'],
    ]);
  });

  it('says so when it begins sooner than some states allow', () => {
    show(page());
    fireEvent.click(button('Add rule'));
    const hint = () => screen.queryByText('Some states ask for 30 days’ notice.');
    expect(hint()).toBeNull();
    fireEvent.change(field('From'), { target: { value: day(29) } });
    expect(hint()).toBeTruthy();
    fireEvent.change(field(/^From/), { target: { value: day(31) } });
    expect(hint()).toBeNull();
  });

  it('asks about an email only where one can be sent', () => {
    const asks = (given: RulePage) => {
      show(given);
      fireEvent.click(button('Add rule'));
      const there = screen.queryByLabelText('Email tenants');
      cleanup();
      return Boolean(there);
    };
    expect(asks(page())).toBe(true);
    expect(asks(page({ email: false }))).toBe(false);
    expect(asks(page({ places: [places[1]] }))).toBe(false);
  });

  it('says what is wrong, and is the same rule when it is sent again', async () => {
    const user = userEvent.setup();
    mocks.page.mockResolvedValue(everywhere(rule()));
    mocks.send
      .mockResolvedValueOnce(answer({ problems: { title: 'Enter a title.' }, message: '' }))
      .mockResolvedValueOnce(
        answer({ problems: {}, message: 'The rule could not be saved. Try again.' }),
      )
      .mockRejectedValueOnce(new Error('offline'));
    show(page());
    await user.click(button('Add rule'));
    const save = () => pressButton('Add rule', screen.getByRole('dialog', { name: 'Add rule' }));
    await save();
    expect(await screen.findByText('Enter a title.')).toBeTruthy();
    expect(document.activeElement).toBe(field(/^Title/));
    const key = sent()('key');
    for (const time of [1, 2]) {
      await save();
      const said = await screen.findByText('The rule could not be saved. Try again.');
      expect(said.closest('[role="alert"]'), `time ${time}`).toBeTruthy();
      expect(sent()('key')).toEqual(key);
    }
    expect(mocks.page).not.toHaveBeenCalled();
    await save();
    expect(await screen.findByText('Rule added')).toBeTruthy();
    expect(sent()('key')).toEqual(key);
  });

  it('takes files, and says at once which it can’t', async () => {
    const user = userEvent.setup({ applyAccept: false });
    mocks.page.mockResolvedValue(everywhere(rule()));
    show(page());
    await user.click(button('Add rule'));
    const add = (...files: File[]) => user.upload(screen.getByLabelText(/^Add a file/), files);
    const save = () => pressButton('Add rule', screen.getByRole('dialog', { name: 'Add rule' }));
    await add(scan('Plan.pdf'), scan('music.mp3'));
    expect(screen.getByText('Choose a PDF, a Word file or a photo.')).toBeTruthy();
    expect(screen.queryByText('music.mp3')).toBeNull();
    await add(...['a', 'b', 'c', 'd', 'e'].map((name) => scan(`${name}.pdf`)));
    await save();
    expect(await screen.findByText('A rule can have up to 5 files.')).toBeTruthy();
    expect(mocks.send).not.toHaveBeenCalled();
    await user.click(button('Remove a.pdf'));
    await save();
    await screen.findByText('Rule added');
    expect(sent()('file')).toEqual(['Plan.pdf', 'b.pdf', 'c.pdf', 'd.pdf', 'e.pdf']);
  });
});

describe('a rule on the page', () => {
  it('is changed, and keeps the files that aren’t taken off', async () => {
    const user = userEvent.setup();
    const files = [file('map', 'Map.pdf'), file('list', 'List.docx', 'application/msword')];
    const dog = rule({ id: 'dog', title: 'Dog', startsOn: day(-3), files, place: 'lease:gone' });
    const given = page({
      groups: [{ place: 'lease:gone', name: 'Maple Court 3A', people: 'Sam', rules: [dog] }],
    });
    mocks.page.mockResolvedValue(given);
    show(given);
    const links = row('Dog').getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href')).slice(0, 3)).toEqual([
      '/leases/rules/dog/print',
      '/api/files/map/preview',
      '/api/files/list/download',
    ]);
    await user.click(row('Dog').getByRole('button', { name: 'Edit' }));
    // Nobody rents there any more, so it can't be chosen anew. It isn't changed for that.
    const place = field('Applies to') as HTMLSelectElement;
    expect(place.selectedOptions[0].text).toBe('Maple Court 3A');
    // It has counted for some days, so nobody asks for notice.
    expect(screen.queryByText(/30 days/)).toBeNull();
    expect(screen.queryByRole('group', { name: 'Ready-made rules' })).toBeNull();
    await user.click(button('Remove Map.pdf'));
    await user.click(button('Save'));
    expect(await screen.findByText('Rule saved')).toBeTruthy();
    const body = sent();
    expect([body('id'), body('keep'), body('place'), body('startsOn')]).toEqual([
      ...[['dog'], ['list'], ['lease:gone'], [day(-3)]],
    ]);
  });

  it('says whether tenants have been told', () => {
    const says = (over: Partial<Told>, email = true) => {
      show({ ...everywhere(rule({ told: told(over) })), email });
      const item = row('Quiet hours');
      const again = item.queryByRole('button', { name: 'Email tenants' });
      const words = item.queryByText(/mail(ed|ing)|No email/i, { selector: 'p, p *' });
      const said = words?.closest('p')?.textContent ?? null;
      cleanup();
      return [said, Boolean(again)];
    };
    expect(says({})).toEqual(['Not emailed', true]);
    expect(says({ mail: 'soon' })).toEqual(['Emailing tenants…', false]);
    expect(says({ mail: null, again: false })).toEqual([null, false]);
    expect(says({ mail: 'none', missed: 'Kim Lee', again: false })).toEqual([
      'No email to Kim Lee',
      false,
    ]);
    expect(says({ mail: { state: 'failed', at: '', id: 'mail' }, missed: 'Kim Lee' })).toEqual([
      'Email failed · No email to Kim Lee',
      true,
    ]);
    // Without a mail server nobody is told that way.
    expect(says({}, false)).toEqual([null, false]);
  });

  it('is emailed on demand', async () => {
    const user = userEvent.setup();
    mocks.page.mockResolvedValue(everywhere(rule({ told: told({ mail: 'soon' }) })));
    show(everywhere(rule()));
    await user.click(row('Quiet hours').getByRole('button', { name: 'Email tenants' }));
    expect(mocks.tell).toHaveBeenCalledExactlyOnceWith('quiet');
    expect(await screen.findByText('Emailing tenants…')).toBeTruthy();
  });

  it('is looked at again until its emails have left', async () => {
    vi.useFakeTimers();
    const soon = everywhere(rule({ told: told({ mail: 'soon' }) }));
    const left = everywhere(rule({ told: told({ mail: 'none', missed: 'Kim Lee' }) }));
    mocks.page.mockResolvedValueOnce({ ...soon }).mockResolvedValue(left);
    show(soon);
    const wait = (seconds: number) => act(() => vi.advanceTimersByTimeAsync(seconds * 1000));
    await wait(1.9);
    expect(mocks.page).toHaveBeenCalledTimes(0);
    await wait(0.2);
    expect(mocks.page).toHaveBeenCalledTimes(1);
    await wait(8);
    expect(mocks.page).toHaveBeenCalledTimes(2);
    expect(screen.getByText('No email to Kim Lee')).toBeTruthy();
    await wait(600);
    expect(mocks.page).toHaveBeenCalledTimes(2);
  });

  it('is removed, and put back with Undo', async () => {
    const user = userEvent.setup();
    const gone = page({
      removed: [{ id: 'quiet', title: 'Quiet hours', name: 'All homes', removedAt: day(0) }],
    });
    mocks.page.mockResolvedValueOnce(gone).mockResolvedValue(everywhere(rule()));
    show(everywhere(rule({ told: told({ ever: true }) })));
    await user.click(row('Quiet hours').getByRole('button', { name: 'Remove' }));
    const asked = dialog('Remove “Quiet hours”?');
    expect(asked.getByLabelText<HTMLInputElement>('Email tenants').checked).toBe(true);
    await user.click(asked.getByRole('button', { name: 'Remove' }));
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith('quiet', true);
    expect(await screen.findByText('Rule removed')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Quiet hours' })).toBeNull());
    await user.click(button('Undo'));
    expect(mocks.putBack).toHaveBeenCalledExactlyOnceWith('quiet');
    expect(await screen.findByRole('heading', { name: 'Quiet hours' })).toBeTruthy();
  });

  it('is removed in silence where nobody was ever told of it, or nobody is to be', async () => {
    const user = userEvent.setup();
    mocks.page.mockResolvedValue(page());
    show(everywhere(rule(), rule({ id: 'dog', title: 'Dog', told: told({ ever: true }) })));
    await user.click(row('Quiet hours').getByRole('button', { name: 'Remove' }));
    expect(dialog('Remove “Quiet hours”?').queryByLabelText('Email tenants')).toBeNull();
    await user.click(button('Cancel'));
    await user.click(row('Dog').getByRole('button', { name: 'Remove' }));
    await user.click(screen.getByLabelText('Email tenants'));
    await user.click(dialog('Remove “Dog”?').getByRole('button', { name: 'Remove' }));
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith('dog', false);
  });

  it('says why it can’t be removed, and shows what is there now', async () => {
    const user = userEvent.setup();
    mocks.remove.mockResolvedValue({ message: 'This rule is gone. Reload the page.' });
    mocks.page.mockResolvedValue(page());
    show(everywhere(rule()));
    await user.click(row('Quiet hours').getByRole('button', { name: 'Remove' }));
    await user.click(dialog('Remove “Quiet hours”?').getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('This rule is gone. Reload the page.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Quiet hours' })).toBeNull());
  });

  it('is put back from the list of those that were removed', async () => {
    const user = userEvent.setup();
    mocks.page.mockResolvedValue(everywhere(rule()));
    show(
      page({
        removed: [{ id: 'quiet', title: 'Quiet hours', name: 'Maple Court', removedAt: day(-9) }],
      }),
    );
    expect(screen.getByRole('region', { name: 'Removed' }).textContent).toContain('Maple Court');
    await user.click(button('Put back Quiet hours'));
    expect(mocks.putBack).toHaveBeenCalledExactlyOnceWith('quiet');
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Removed' })).toBeNull());
  });
});

describe('the rules on the page of a lease', () => {
  const own = rule({ id: 'dog', title: 'Dog', place: 'lease:lease-a' });
  const maple = rule({ id: 'trash', title: 'Trash', place: 'building:maple' });

  it('say where else they apply, and one can be added for this lease', async () => {
    const user = userEvent.setup();
    mocks.lease.mockResolvedValue(ofLease([own, rule(), maple]));
    showLease(ofLease([]));
    expect(screen.queryByRole('list')).toBeNull();
    await user.click(button('Add rule'));
    expect(field('Applies to').value).toBe('lease:lease-a');
    await user.type(field('Title'), 'Dog');
    await user.click(dialog('Add rule').getByRole('button', { name: 'Add rule' }));
    await screen.findByText('Rule added');
    expect(sent()('place')).toEqual(['lease:lease-a']);
    expect(mocks.lease).toHaveBeenCalledWith('lease-a');
    expect(row('Dog').getByText('This lease')).toBeTruthy();
    expect(row('Quiet hours').getByText('All homes')).toBeTruthy();
    expect(row('Trash').getByText('Maple Court')).toBeTruthy();
  });

  it('are only read before the lease has begun', () => {
    const { container } = showLease(ofLease([]), false);
    expect(container.querySelector('section')).toBeNull();
    cleanup();
    showLease(ofLease([rule()]), false);
    expect(screen.getByText('No loud music.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Add rule|Edit|Remove/ })).toBeNull();
    expect(screen.getByRole('link', { name: 'All house rules' }).getAttribute('href')).toBe(
      '/leases/rules',
    );
  });

  it('go when the lease has ended in the meantime', async () => {
    const user = userEvent.setup();
    mocks.lease.mockResolvedValue(null);
    mocks.tell.mockResolvedValue({ message: 'This rule is gone. Reload the page.' });
    showLease(ofLease([own]));
    await user.click(row('Dog').getByRole('button', { name: 'Email tenants' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'House rules' })).toBeNull());
  });
});
