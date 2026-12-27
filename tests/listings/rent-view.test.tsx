// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  apply: vi.fn(),
  ask: vi.fn(),
  home: vi.fn(),
  homes: vi.fn(),
  mode: vi.fn(),
}));
vi.mock('@/app/rent/actions', () => ({ applyAction: mocks.apply, askAction: mocks.ask }));
vi.mock('@/lib/listings/offered', () => ({ openHome: mocks.home, openHomes: mocks.homes }));
vi.mock('@/lib/listings/apply', () => ({ applyMode: mocks.mode }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ host: 'rentals.example', 'x-forwarded-proto': 'https' }),
}));

import HomePage, { generateMetadata } from '@/app/rent/[landlord]/[home]/page';
import ApplyPage from '@/app/rent/[landlord]/[home]/apply/page';
import AskPage from '@/app/rent/[landlord]/[home]/ask/page';
import LandlordPage, { generateMetadata as landlordMetadata } from '@/app/rent/[landlord]/page';
import type { Offered } from '@/lib/listings/core';
import { pressButton } from '../press';
import { offeredHome, TODAY } from './sample';

const landlord = { name: 'Harbor Homes', slug: 'harbor-homes' };
const PATH = '/rent/harbor-homes/2-bed-apartment-in-austin-a2b3';
const words = (elements: Iterable<Element>) => [...elements].map(({ textContent }) => textContent);

/** Every page looks its home up once, so every test has an address of its own. */
let times = 0;
const at = () => ({
  params: Promise.resolve({ landlord: 'harbor-homes', home: `home-${++times}` }),
});
const offer = (over: Partial<Offered> | null = {}) =>
  mocks.home.mockResolvedValue({
    landlord,
    home: over && offeredHome(over),
    listing: { id: 'l', organizationId: 'org', unitId: 'u', openedById: null },
  });

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ now: new Date(`${TODAY}T18:00:00Z`), toFake: ['Date'] });
  vi.stubEnv('ROCKETRENTAL_APP_URL', '');
  window.matchMedia = vi.fn(() => ({ matches: true })) as unknown as typeof window.matchMedia;
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  HTMLElement.prototype.scrollTo = vi.fn() as typeof HTMLElement.prototype.scrollTo;
  mocks.mode.mockResolvedValue('live');
  mocks.homes.mockResolvedValue({ landlord, homes: [] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('the page of a home', () => {
  it('says what it costs, what goes with it and what can be done', async () => {
    offer({ moveInFeeCents: 15_000, freeOn: '2027-01-01' });
    render(await HomePage(at()));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('1 Maple St, Unit 3A');
    expect(screen.getByText(/Austin, TX 78701/).textContent).toBe('Austin, TX 78701 · Map');
    const map = new URL(screen.getByRole('link', { name: 'Map' }).getAttribute('href')!);
    expect(map.searchParams.get('query')).toBe('1 Maple St, Unit 3A, Austin, TX 78701');
    expect(words(document.querySelectorAll('dl > div'))).toEqual([
      ...['AvailableJan 1, 2027', 'Deposit$1,850', 'Move-in fee$150', 'PetsCats'],
    ]);
    expect(words(screen.getAllByRole('listitem'))).toEqual(['Dishwasher', 'Shared laundry']);
    const card = within(screen.getByRole('complementary', { name: 'Price' }));
    expect(card.getByText('$1,850')).toBeTruthy();
    expect(card.getAllByRole('link').map((link) => [link.textContent, link.className])).toEqual([
      ['Apply', 'btn btn-primary'],
      ['Ask a question', 'btn btn-secondary'],
      ['(512) 555-0100', expect.stringContaining('btn btn-secondary')],
    ]);
    expect(card.getByRole('link', { name: 'Call (512) 555-0100' }).getAttribute('href')).toBe(
      'tel:5125550100',
    );
  });

  it('leaves out what nobody said, and an address that isn’t to be shown', async () => {
    offer({
      ...{ title: '2-bed apartment in Austin', place: null, size: '', text: null, phone: null },
      ...{ rentCents: 0, features: [], photos: [], depositCents: null, pets: null },
    });
    const { container } = render(await HomePage(at()));
    expect(screen.queryByRole('link', { name: 'Map' })).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(words(document.querySelectorAll('dl > div'))).toEqual(['AvailableNow']);
    expect(words(within(screen.getByRole('complementary')).getAllByRole('link'))).toEqual([
      ...['Apply', 'Ask a question'],
    ]);
    expect(container.textContent).toContain('Price on request');
    expect(container.textContent).not.toMatch(/a month|Maple|undefined|null/);
  });

  it('offers questions alone where nobody can apply', async () => {
    offer({ phone: null });
    mocks.mode.mockResolvedValue('off');
    render(await HomePage(at()));
    const [ask, ...rest] = within(screen.getByRole('complementary')).getAllByRole('link');
    expect([ask.textContent, ask.className]).toEqual(['Ask a question', 'btn btn-primary']);
    expect(rest).toEqual([]);
  });

  it('says so when somebody has it, and what else there is', async () => {
    offer(null);
    mocks.homes.mockResolvedValue({
      landlord,
      homes: [offeredHome({ slug: 'other', title: '9 Cedar Row' })],
    });
    const { unmount } = render(await HomePage(at()));
    expect(words(screen.getAllByRole('heading'))).toEqual([
      ...['This home is no longer available', 'Other homes'],
    ]);
    expect(screen.getByRole('link', { name: /9 Cedar Row/ }).getAttribute('href')).toBe(
      '/rent/harbor-homes/other',
    );
    unmount();
    mocks.homes.mockResolvedValue({ landlord, homes: [] });
    render(await HomePage(at()));
    expect(words(screen.getAllByRole('heading'))).toEqual(['This home is no longer available']);
  });

  it('isn’t there for an address nobody gave out', async () => {
    mocks.home.mockResolvedValue(null);
    await expect(HomePage(at())).rejects.toMatchObject({
      digest: expect.stringContaining('404'),
    });
  });

  it('tells other sites what to show of it', async () => {
    offer();
    const said = await generateMetadata(at());
    expect(said).toMatchObject({
      title: '1 Maple St, Unit 3A | Harbor Homes',
      description: '$1,850 a month · 2 beds · 1 bath · 900 sq ft · Austin, TX 78701',
      openGraph: { siteName: 'Harbor Homes', images: [{ width: 1600, height: 1000 }] },
    });
    expect(String(said.metadataBase)).toBe('https://rentals.example/');
    expect(said.robots).toBeUndefined();
    vi.stubEnv('ROCKETRENTAL_APP_URL', 'https://homes.example');
    offer({ photos: [], place: null, rentCents: 0 });
    const bare = await generateMetadata(at());
    expect(String(bare.metadataBase)).toBe('https://homes.example/');
    expect(bare.description).toBe('2 beds · 1 bath · 900 sq ft');
    expect(bare.openGraph?.images).toBeUndefined();
    offer(null);
    expect(await generateMetadata(at())).toEqual({
      title: 'No longer available | Harbor Homes',
      robots: { index: false, follow: false },
    });
  });
});

describe('all homes of a landlord', () => {
  const landlordAt = () => ({ params: Promise.resolve({ landlord: `harbor-homes-${++times}` }) });

  it('stand beside each other', async () => {
    mocks.homes.mockResolvedValue({
      landlord,
      homes: [
        offeredHome(),
        offeredHome({ slug: 'b', title: '9 Cedar Row', freeOn: '2026-12-31', photos: [] }),
        offeredHome({ slug: 'c', title: 'Studio in Austin', size: '', rentCents: 0, place: null }),
      ],
    });
    render(await LandlordPage(landlordAt()));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Harbor Homes');
    expect(screen.getByText('3 homes for rent')).toBeTruthy();
    expect(words(screen.getAllByRole('listitem'))).toEqual([
      'Available now$1,850 a month1 Maple St, Unit 3A2 beds · 1 bath · 900 sq ft',
      'Available Dec 31$1,850 a month9 Cedar Row2 beds · 1 bath · 900 sq ft',
      'Available nowPrice on request Studio in Austin',
    ]);
    const [first, second] = screen.getAllByRole('link');
    expect(first.getAttribute('href')).toBe(PATH);
    expect(first.querySelector('img')!.getAttribute('src')).toBe(`${PATH}/photos/living-small.jpg`);
    expect(second.querySelector('img')).toBeNull();
    expect((await landlordMetadata(landlordAt())).robots).toBeUndefined();
  });

  it('can be none', async () => {
    render(await LandlordPage(landlordAt()));
    expect(words(screen.getAllByRole('heading'))).toEqual([
      ...['Harbor Homes', 'Nothing for rent right now'],
    ]);
    expect((await landlordMetadata(landlordAt())).robots).toEqual({ index: false, follow: false });
    mocks.homes.mockResolvedValue(null);
    await expect(LandlordPage(landlordAt())).rejects.toMatchObject({
      digest: expect.stringContaining('404'),
    });
  });
});

describe('the photos', () => {
  const viewer = () => screen.getByRole<HTMLDialogElement>('dialog', { name: 'Photos' });
  const show = async (over: Partial<Offered> = {}) => {
    offer(over);
    render(await HomePage(at()));
  };
  const frames = () => new Promise((resolve) => requestAnimationFrame(resolve));

  it('open over the whole screen, at the one that was pressed', async () => {
    await show();
    const links = screen.getAllByRole('link', { name: /^Photo/ });
    expect(links.map(({ ariaLabel }) => ariaLabel)).toEqual([
      ...['Photo 1 of 3', 'Photo 2 of 3', 'Photo 3 of 3'],
    ]);
    // Until then only those on the page are loaded.
    expect(document.querySelectorAll('dialog img')).toHaveLength(0);
    await userEvent.click(links[1]);
    await frames();
    const box = within(viewer());
    const place = () => viewer().querySelector('header span')!.textContent;
    await waitFor(() => expect(place()).toBe('2 / 3'));
    expect(box.getAllByRole('img').map((image) => image.getAttribute('alt'))).toEqual([
      ...['Photo 1 of 3', 'Photo 2 of 3', 'Photo 3 of 3'],
    ]);
    await userEvent.click(box.getByRole('button', { name: 'Next photo' }));
    expect(place()).toBe('3 / 3');
    expect(box.getByRole<HTMLButtonElement>('button', { name: 'Next photo' }).disabled).toBe(true);
    fireEvent.keyDown(viewer(), { key: 'ArrowRight' });
    expect(place()).toBe('3 / 3');
    fireEvent.keyDown(viewer(), { key: 'ArrowLeft' });
    fireEvent.keyDown(viewer(), { key: 'ArrowLeft' });
    expect(place()).toBe('1 / 3');
    expect(box.getByRole<HTMLButtonElement>('button', { name: 'Previous photo' }).disabled).toBe(
      true,
    );
    await userEvent.click(box.getByRole('button', { name: 'Close' }));
    expect(document.querySelector('dialog')!.open).toBe(false);
  });

  it('are links for whoever wants one by itself', async () => {
    await show();
    const [first] = screen.getAllByRole('link', { name: /^Photo/ });
    expect(first.getAttribute('href')).toMatch(/\/photos\/living-large\.jpg$/);
    let stopped = true;
    const follow = (event: Event) => {
      stopped = event.defaultPrevented;
      event.preventDefault();
    };
    window.addEventListener('click', follow, { once: true });
    fireEvent.click(first, { ctrlKey: true });
    expect(stopped).toBe(false);
    expect(document.querySelector('dialog')!.open).toBe(false);
  });

  it('need no counting when there is one', async () => {
    await show({ photos: [{ id: 'living', width: 1600, height: 1000 }] });
    expect(screen.queryByRole('button', { name: /All/ })).toBeNull();
    expect(screen.queryByText('1 / 1', { selector: 'span[aria-hidden]' })).toBeNull();
  });
});

describe('writing about a home', () => {
  const field = (name: string | RegExp) => screen.getByLabelText<HTMLInputElement>(name);
  const fill = async (fields: Record<string, string>) => {
    for (const [name, value] of Object.entries(fields)) await userEvent.type(field(name), value);
  };

  it('asks for a name and an address to send the link to', async () => {
    offer();
    render(await ApplyPage(at()));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Apply');
    expect(screen.getByRole('link', { name: /1 Maple St/ }).textContent).toBe(
      '1 Maple St, Unit 3A$1,850 a month',
    );
    await pressButton('Email me the link');
    expect(screen.getByText('Enter your name.')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(field('Name')));
    expect(mocks.apply).not.toHaveBeenCalled();

    await fill({ Name: 'Grace Turner', Email: 'grace@example.com' });
    mocks.apply.mockResolvedValue({
      ...{ name: 'Grace Turner', email: 'grace@example.com', phone: '', text: '', attempt: 1 },
      sent: true,
    });
    await pressButton('Email me the link');
    const answer = await screen.findByRole('status');
    expect(answer.textContent).toBe(
      'Check your inboxWe sent a link to grace@example.com.Not there? Check spam.Back to the home',
    );
    await waitFor(() => expect(document.activeElement).toBe(answer));
    const [slug, home, , data] = mocks.apply.mock.lastCall!;
    expect([slug, home]).toEqual(['harbor-homes', '2-bed-apartment-in-austin-a2b3']);
    expect(Object.fromEntries(data)).toEqual({
      ...{ name: 'Grace Turner', email: 'grace@example.com', subject: '' },
    });
  });

  it('shows the email in a sandbox', async () => {
    offer();
    render(await ApplyPage(at()));
    await fill({ Name: 'Grace Turner', Email: 'grace@example.com' });
    mocks.apply.mockResolvedValue({
      ...{ name: 'Grace Turner', email: 'grace@example.com', phone: '', text: '', attempt: 1 },
      ...{ sent: true, mail: '/apply/secret/email' },
    });
    await pressButton('Email me the link');
    expect((await screen.findByRole('status')).textContent).toContain(
      'Sandbox: the email to grace@example.com isn’t sent.',
    );
    expect(screen.getByRole('link', { name: 'View email' }).getAttribute('href')).toBe(
      '/apply/secret/email',
    );
  });

  it('keeps what was typed when the server says no', async () => {
    offer({ rentCents: 0, photos: [] });
    render(await AskPage(at()));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Ask a question');
    await fill({ Name: 'Grace Turner', Email: 'grace@example.com', Question: 'Two cars?' });
    const asked = {
      ...{ name: 'Grace Turner', email: 'grace@example.com', phone: '', text: 'Two cars?' },
    };
    mocks.ask.mockResolvedValue({ ...asked, attempt: 1, error: 'Too many requests.' });
    await pressButton('Send');
    expect((await screen.findByRole('alert')).textContent).toContain('Too many requests.');
    expect([field('Name'), field('Email'), field('Question')].map(({ value }) => value)).toEqual([
      ...['Grace Turner', 'grace@example.com', 'Two cars?'],
    ]);
    mocks.ask.mockResolvedValue({ ...asked, attempt: 2, sent: true });
    await pressButton('Send');
    expect((await screen.findByRole('status')).textContent).toBe(
      'Question sentHarbor Homes will answer to grace@example.com.Back to the home',
    );
  });

  it('has a field no person fills in', async () => {
    offer();
    render(await AskPage(at()));
    const trap = document.querySelector<HTMLInputElement>('input[name="subject"]')!;
    expect(trap.tabIndex).toBe(-1);
    expect(trap.closest('[aria-hidden="true"]')).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Subject' })).toBeNull();
  });

  it('leads back to the page of the home once that isn’t possible', async () => {
    const redirected = (page: Promise<unknown>) =>
      expect(page).rejects.toMatchObject({
        digest: expect.stringContaining('/rent/harbor-homes/'),
      });
    offer(null);
    await redirected(ApplyPage(at()));
    await redirected(AskPage(at()));
    offer();
    mocks.mode.mockResolvedValue('off');
    await redirected(ApplyPage(at()));
    render(await AskPage(at()));
    expect(screen.getByRole('button', { name: 'Send' })).toBeTruthy();
  });
});
