// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  market: vi.fn(),
  draft: vi.fn(),
  save: vi.fn(),
  close: vi.fn(),
  settle: vi.fn(),
  forget: vi.fn(),
  invite: vi.fn(),
  copy: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('@/app/(manager)/leasing/actions', () => ({
  loadLeasingAction: mocks.load,
  loadMarketAction: mocks.market,
  loadListingAction: mocks.draft,
  saveListingAction: mocks.save,
  closeListingAction: mocks.close,
  answerQuestionAction: mocks.settle,
  removeQuestionAction: mocks.forget,
  inviteAction: mocks.invite,
}));
vi.mock('@/components/ui/copy', () => ({ copyText: mocks.copy }));

import { LeasingView } from '@/components/leasing/LeasingView';
import { ToastProvider } from '@/components/ui';
import type { Leasing } from '@/lib/leasing/types';
import type { ListingDraft } from '@/lib/listings/store';
import { home, TODAY, until } from '../homes/sample';
import { pressButton } from '../press';
import { invitedAs, leasing, listed, question, toFill } from './sample';

const draft: ListingDraft = {
  ...{ rentCents: 185_000, depositCents: 185_000, moveInFeeCents: null, freeOn: null, pets: null },
  ...{ text: '', phone: '', showsAddress: true, chosen: [] },
  photos: [
    { id: 'p1', name: 'Living room.jpg' },
    { id: 'p2', name: 'Kitchen.jpg' },
    { id: 'p3', name: 'Front.png' },
  ],
  depositCap: { state: 'Kansas', months: 1 },
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ now: new Date(`${TODAY}T18:00:00Z`), toFake: ['Date'] });
  window.matchMedia = vi.fn(() => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
  mocks.market.mockResolvedValue(null);
  mocks.draft.mockResolvedValue(draft);
  mocks.copy.mockResolvedValue(true);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const show = (opening: Leasing['openings'][number], over: Partial<Leasing> = {}) => {
  const given = leasing([opening], over);
  mocks.load.mockResolvedValue(given);
  window.history.replaceState(null, '', '/leasing?home=1a');
  return render(
    <ToastProvider>
      <LeasingView leasing={given} />
    </ToastProvider>,
  );
};
const panel = () => screen.getByRole('complementary', { name: 'Maple Court 1A' });
const beside = () => within(panel());
const words = (elements: Iterable<Element>) => [...elements].map(({ textContent }) => textContent);
const section = (name: string) =>
  beside().getByRole('heading', { name }).closest<HTMLElement>('section')!;
const press = (name: string, within?: HTMLElement) => pressButton(name, within ?? panel());
const sent = () => Object.fromEntries(mocks.save.mock.lastCall![1] as FormData);
/** The photos in the form, with the number of those that are picked. */
const photos = () =>
  within(beside().getByRole('group', { name: 'Photos' }))
    .getAllByRole('button', { name: /\.(jpg|png)/ })
    .map(({ ariaLabel }) => ariaLabel);

describe('a home that isn’t offered yet', () => {
  it('gets a page with what is typed', async () => {
    show(toFill('1a'));
    await press('List');
    expect(await beside().findByLabelText('Rent')).toBeTruthy();
    expect(mocks.draft).toHaveBeenCalledWith('1a');
    expect(beside().getByRole('heading', { name: 'New listing' })).toBeTruthy();
    const field = (name: RegExp) => beside().getByLabelText<HTMLInputElement>(name);
    expect([/^Rent/, /^Deposit/, /^Free from/].map((name) => field(name).value)).toEqual([
      '1,850',
      '1,850',
      '',
    ]);

    await userEvent.click(beside().getByRole('button', { name: 'Kitchen.jpg' }));
    await userEvent.click(beside().getByRole('button', { name: 'Living room.jpg' }));
    expect(photos()).toEqual(['Living room.jpg, number 2', 'Kitchen.jpg, number 1', 'Front.png']);
    await userEvent.selectOptions(field(/^Pets/), 'Cats');
    await userEvent.type(field(/^Description/), 'Two rooms.');
    mocks.save.mockResolvedValue({ saved: true, href: '/rent/harbor-homes/home' });
    mocks.load.mockResolvedValue(leasing([toFill('1a', { listing: listed() })]));
    await press('Publish');
    const toast = (await screen.findByText('Listing published')).closest<HTMLElement>('[role]')!;
    expect(within(toast).getByRole('link', { name: 'View' }).getAttribute('href')).toBe(
      '/rent/harbor-homes/home',
    );
    expect(mocks.save.mock.lastCall![0]).toBe('1a');
    expect(sent()).toEqual({
      ...{ photos: 'p2,p1', rent: '1,850', deposit: '1,850', moveInFee: '', freeOn: '' },
      ...{ pets: 'CATS', phone: '', text: 'Two rooms.', showsAddress: 'on' },
    });
    await waitFor(() => expect(section('Listing').textContent).toContain('Since Dec 20'));
    expect(beside().queryByLabelText('Rent')).toBeNull();
  });

  it('starts on the day its tenants are gone, if that is still to come', async () => {
    const leaving = home('1a', { ...until('2027-02-28', null, '2027-02-28') });
    show(toFill('1a', { home: leaving, free: '2027-03-01' }));
    await press('List');
    const day = async () =>
      ((await beside().findByLabelText(/^Free from/)) as HTMLInputElement).value;
    expect(await day()).toBe('2027-03-01');
    cleanup();
    // What was said the last time is over.
    mocks.draft.mockResolvedValue({ ...draft, freeOn: '2026-06-01' });
    show(toFill('1a', { free: '2026-10-01' }));
    await press('List');
    expect(await day()).toBe('');
    cleanup();
    mocks.draft.mockResolvedValue({ ...draft, freeOn: '2027-04-15' });
    show(toFill('1a', { home: leaving, free: '2027-03-01' }));
    await press('List');
    expect(await day()).toBe('2027-04-15');
  });

  it('is pointed at the limit of its state and at words that can break the law', async () => {
    show(toFill('1a'));
    await press('List');
    const deposit = await beside().findByLabelText(/^Deposit/);
    expect(panel().textContent).not.toContain('limit');
    await userEvent.clear(deposit);
    await userEvent.type(deposit, '3700');
    expect(beside().getByText('Kansas limit: $1,850')).toBeTruthy();
    await userEvent.clear(beside().getByLabelText('Rent'));
    await userEvent.type(beside().getByLabelText('Rent'), '3700');
    expect(panel().textContent).not.toContain('limit');
    await userEvent.type(beside().getByLabelText(/^Description/), 'Quiet, no kids.');
    expect(beside().getByText('“No kids” can break fair housing law.')).toBeTruthy();
  });

  it('says what is wrong, and keeps what was typed', async () => {
    show(toFill('1a'));
    await press('List');
    await userEvent.clear(await beside().findByLabelText('Rent'));
    mocks.save.mockResolvedValue({ problems: { rent: 'Enter the rent.' } });
    await press('Publish');
    await waitFor(() => expect(document.activeElement).toBe(beside().getByLabelText('Rent')));
    expect(beside().getByText('Enter the rent.')).toBeTruthy();
    mocks.save.mockResolvedValue({ problems: { photos: 'A photo was removed. Choose again.' } });
    await userEvent.type(beside().getByLabelText('Rent'), '1900');
    await press('Publish');
    expect((await beside().findByRole('alert')).textContent).toBe(
      'A photo was removed. Choose again.',
    );
    expect(beside().getByLabelText<HTMLInputElement>('Rent').value).toBe('1900');
    await press('Cancel');
    expect(beside().queryByLabelText('Rent')).toBeNull();
  });

  it('can’t be filled in when it didn’t load', async () => {
    mocks.draft.mockRejectedValue(new Error('offline'));
    show(toFill('1a'));
    await press('List');
    expect((await beside().findByRole('alert')).textContent).toContain(
      'The listing could not be loaded. Try again.',
    );
    expect(beside().queryByRole('button', { name: 'Publish' })).toBeNull();
    await press('Cancel');
    expect(beside().getByRole('button', { name: 'List' })).toBeTruthy();
  });
});

describe('the photos of a listing', () => {
  const open = async (over: Partial<ListingDraft> = {}) => {
    mocks.draft.mockResolvedValue({ ...draft, ...over });
    show(toFill('1a', { listing: listed() }));
    await press('Edit', section('Listing'));
    await beside().findByLabelText('Rent');
  };
  const add = (...files: File[]) =>
    fireEvent.change(beside().getByLabelText('Add photos'), { target: { files } });
  const photo = (name: string, type = 'image/jpeg') => new File(['x'], name, { type });

  it('keep the order they were picked in, and close the gap when one goes', async () => {
    await open({ chosen: ['p3', 'p1'] });
    expect(beside().getByRole('heading', { name: 'Edit listing' })).toBeTruthy();
    // While it is changed, its other buttons are away.
    expect(beside().queryByRole('heading', { name: 'Listing' })).toBeNull();
    expect(photos()).toEqual(['Living room.jpg, number 2', 'Kitchen.jpg', 'Front.png, number 1']);
    await userEvent.click(beside().getByRole('button', { name: 'Front.png, number 1' }));
    expect(photos()).toEqual(['Living room.jpg, number 1', 'Kitchen.jpg', 'Front.png']);
    await press('Choose all');
    expect(photos()).toEqual([
      'Living room.jpg, number 1',
      'Kitchen.jpg, number 2',
      'Front.png, number 3',
    ]);
    expect(beside().queryByRole('button', { name: 'Choose all' })).toBeNull();
    mocks.save.mockResolvedValue({ saved: true, href: '/rent/harbor-homes/home' });
    await press('Save');
    expect(await screen.findByText('Listing saved')).toBeTruthy();
    expect(sent().photos).toBe('p1,p2,p3');
  });

  it('stop at twenty', async () => {
    const many = Array.from({ length: 21 }, (_, index) => ({
      id: `m${index}`,
      name: `${index}.jpg`,
    }));
    await open({ photos: many, chosen: many.slice(0, 20).map(({ id }) => id) });
    expect(beside().queryByRole('button', { name: 'Choose all' })).toBeNull();
    await userEvent.click(beside().getByRole('button', { name: '20.jpg' }));
    expect(beside().getByRole('alert').textContent).toBe('Choose up to 20 photos.');
    expect(photos().at(-1)).toBe('20.jpg');
  });

  it('can be added, one after the other', async () => {
    await open({ chosen: ['p1'] });
    const asked: FormData[] = [];
    let answer: (response: Response) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn((_: string, { body }: { body: FormData }) => {
        asked.push(body);
        return new Promise<Response>((resolve) => (answer = resolve));
      }),
    );
    const said = (body: object, status = 200) => answer(Response.json(body, { status }));
    add(photo('Porch.jpg'), photo('Bath.png', 'image/png'));
    await waitFor(() => expect(asked).toHaveLength(1));
    const save = beside().getByRole<HTMLButtonElement>('button', { name: 'Save' });
    expect(save.disabled).toBe(true);
    expect(Object.fromEntries([...asked[0]].filter(([name]) => name !== 'file'))).toEqual({
      ...{ targetType: 'unit', targetId: '1a', kind: 'PHOTO' },
    });
    said({ file: { id: 'n1', name: 'Porch.jpg', url: '/x' } });
    await waitFor(() => expect(asked).toHaveLength(2));
    said({ error: 'This home has 10 photos already.' }, 400);
    expect((await beside().findByRole('alert')).textContent).toBe(
      'This home has 10 photos already.',
    );
    await waitFor(() => expect(save.disabled).toBe(false));
    expect(photos()).toEqual([
      'Living room.jpg, number 1',
      'Kitchen.jpg',
      'Front.png',
      'Porch.jpg, number 2',
    ]);
  });

  it('must be of a kind every browser shows, and not too large', async () => {
    await open();
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    add(photo('Porch.heic', 'image/heic'));
    expect((await beside().findByRole('alert')).textContent).toBe('Choose photos as JPG or PNG.');
    const large = photo('Large.jpg');
    Object.defineProperty(large, 'size', { value: 26 * 1024 * 1024 });
    add(large);
    await waitFor(() =>
      expect(beside().getByRole('alert').textContent).toBe('A photo can have up to 25 MB.'),
    );
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockRejectedValue(new Error('offline'));
    add(photo('Porch.jpg'));
    await waitFor(() =>
      expect(beside().getByRole('alert').textContent).toBe(
        'Porch.jpg could not be added. Try again.',
      ),
    );
  });
});

describe('a home that is offered', () => {
  it('has a link and an ad to pass on', async () => {
    show(toFill('1a', { listing: listed() }), { page: '/rent/harbor-homes' });
    const listing = section('Listing');
    expect(words(listing.querySelectorAll('button, a'))).toEqual([
      ...['Copy link', 'Copy ad', 'View', 'Edit', 'Close'],
    ]);
    const path = '/rent/harbor-homes/2-bed-apartment-in-austin-a2b3';
    expect(within(listing).getByRole('link', { name: 'View' }).getAttribute('href')).toBe(path);
    await press('Copy link', listing);
    expect(await screen.findByText('Link copied')).toBeTruthy();
    expect(mocks.copy).toHaveBeenLastCalledWith(`${window.location.origin}${path}`);
    await press('Copy ad', listing);
    expect(await screen.findByText('Ad copied')).toBeTruthy();
    expect(mocks.copy.mock.lastCall![0]).toMatch(
      /^2-bed apartment in Austin · \$1,850 a month\n[\s\S]+\/rent\/harbor-homes\/2-bed-/,
    );
    mocks.copy.mockResolvedValue(false);
    await press('Copy ad', listing);
    expect(await screen.findByText('The ad could not be copied.')).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Public page', hidden: true }).getAttribute('href'),
    ).toBe('/rent/harbor-homes');
  });

  it('is taken away with one press', async () => {
    show(toFill('1a', { listing: listed() }));
    expect(screen.queryByRole('link', { name: 'Public page', hidden: true })).toBeNull();
    mocks.close.mockResolvedValue({ saved: true });
    mocks.load.mockResolvedValue(leasing([toFill('1a')]));
    await press('Close', section('Listing'));
    expect(await screen.findByText('Listing closed')).toBeTruthy();
    expect(mocks.close).toHaveBeenCalledWith('1a');
    await waitFor(() => expect(beside().queryByRole('heading', { name: 'Listing' })).toBeNull());
    expect(beside().getByRole('button', { name: 'List' })).toBeTruthy();
  });

  it('says who asked for a link there', () => {
    const invited = [
      invitedAs('ann', { asked: true }),
      invitedAs('bob'),
      invitedAs('cy', { asked: true, state: 'unsent', sent: null }),
    ];
    show(toFill('1a', { listing: listed(), invited }));
    expect(words(section('Invited').querySelectorAll('[class*="line"]'))).toEqual([
      'Ann LeeFrom listing Dec 24',
      'Bob LeeSent Dec 24',
      'Cy LeeNot sent',
    ]);
  });
});

describe('questions about a home', () => {
  const grace = question('grace', { phone: '(512) 555-0188', text: 'Two cars?\nAnd a dog?' });
  const owen = question('owen', { answered: true });

  it('are answered by email, and are then done', async () => {
    show(toFill('1a', { listing: listed(), questions: [grace, owen] }));
    const box = section('Questions');
    expect(words(box.querySelectorAll('b, small, p, button, a[href^="mailto"]'))).toEqual([
      ...['Grace Lee', 'Dec 23 · grace@example.com', 'Two cars?\nAnd a dog?'],
      ...['Reply', 'Invite', 'Answered', 'Remove'],
      ...['Owen Lee', 'Dec 23 · owen@example.com', 'Is there parking?'],
      ...['Reply', 'Invite', 'Not answered', 'Remove'],
    ]);
    expect(within(box).getByRole('link', { name: 'Call Grace Lee' }).getAttribute('href')).toBe(
      'tel:5125550188',
    );
    const [reply] = within(box).getAllByRole('link', { name: 'Reply' });
    const mail = new URL(reply.getAttribute('href')!);
    expect([mail.protocol, mail.pathname]).toEqual(['mailto:', 'grace@example.com']);
    expect(Object.fromEntries(mail.searchParams)).toEqual({
      subject: 'Re: 1 Maple St, Unit 3A',
      body: '\r\n\r\n> Two cars?\r\n> And a dog?',
    });
    reply.addEventListener('click', (event) => event.preventDefault());
    mocks.settle.mockResolvedValue({ saved: true });
    await userEvent.click(reply);
    expect(mocks.settle).toHaveBeenLastCalledWith('grace', true);
    // It wasn't after all.
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(mocks.settle).toHaveBeenLastCalledWith('grace', false));
  });

  it('are marked as answered by hand, and as open again', async () => {
    show(toFill('1a', { questions: [grace] }));
    const toggle = (name: string) =>
      within(section('Questions')).getByRole<HTMLButtonElement>('button', { name });
    const next = (answered: boolean) =>
      mocks.load.mockResolvedValue(
        leasing([toFill('1a', { questions: [{ ...grace, answered }] })]),
      );
    const answer = Promise.withResolvers<{ saved: true }>();
    mocks.settle.mockReturnValueOnce(answer.promise);
    next(true);
    toggle('Answered').focus();
    await userEvent.keyboard('{Enter}');
    expect(toggle('Answered').getAttribute('aria-busy')).toBe('true');
    // Once more while it is on its way.
    await userEvent.keyboard('{Enter}');
    await act(async () => answer.resolve({ saved: true }));
    await waitFor(() => expect(toggle('Not answered')).toBe(document.activeElement));
    expect(mocks.settle.mock.calls).toEqual([['grace', true]]);
    await waitFor(() => expect(toggle('Not answered').getAttribute('aria-busy')).toBe('false'));

    mocks.settle.mockResolvedValueOnce({ saved: true });
    next(false);
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(toggle('Answered')).toBe(document.activeElement));
    expect(mocks.settle.mock.lastCall).toEqual(['grace', false]);
  });

  it('that were answered stay so when somebody writes once more', async () => {
    show(toFill('1a', { questions: [owen] }));
    const reply = within(section('Questions')).getByRole('link', { name: 'Reply' });
    expect(reply.getAttribute('href')).toContain(encodeURIComponent('Re: your question'));
    reply.addEventListener('click', (event) => event.preventDefault());
    await userEvent.click(reply);
    expect(mocks.settle).not.toHaveBeenCalled();
  });

  it('can be removed, and whoever asked can be invited', async () => {
    show(toFill('1a', { listing: listed(), questions: [grace] }));
    await press('Invite', section('Questions'));
    const field = (name: string) => beside().getByLabelText<HTMLInputElement>(name).value;
    expect([field('Full name'), field('Email')]).toEqual(['Grace Lee', 'grace@example.com']);
    await press('Cancel');
    mocks.forget.mockResolvedValue({ saved: true });
    mocks.load.mockResolvedValue(leasing([toFill('1a', { listing: listed() })]));
    await press('Remove', section('Questions'));
    expect(await screen.findByText('Question removed')).toBeTruthy();
    expect(mocks.forget).toHaveBeenCalledWith('grace');
    await waitFor(() => expect(beside().queryByRole('heading', { name: 'Questions' })).toBeNull());
  });
});
