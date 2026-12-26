import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  headers: vi.fn(),
  after: vi.fn(),
  home: vi.fn(),
  ask: vi.fn(),
  tell: vi.fn(),
  mode: vi.fn(),
  link: vi.fn(),
}));
vi.mock('next/headers', () => ({ headers: mocks.headers }));
vi.mock('next/server', () => ({ after: mocks.after }));
vi.mock('@/lib/listings/offered', () => ({ openHome: mocks.home }));
vi.mock('@/lib/listings/questions', () => ({ askQuestion: mocks.ask }));
vi.mock('@/lib/listings/news', () => ({ tellQuestion: mocks.tell }));
vi.mock('@/lib/listings/apply', () => ({ applyMode: mocks.mode, sendApplyLink: mocks.link }));

import { applyAction, askAction, type AskState } from '@/app/rent/actions';
import { ListingError } from '@/lib/listings/core';
import { offeredHome } from './sample';

const NOTHING: AskState = { name: '', email: '', phone: '', text: '', attempt: 0 };
const found = {
  landlord: { name: 'Harbor Homes', slug: 'harbor-homes' },
  home: offeredHome(),
  listing: { id: 'listing', organizationId: 'org', unitId: 'unit', openedById: 'jordan' },
};
/** Everybody writes from an address of their own, so that no test is in the way of another. */
let person = 0;
const typed = (over: Record<string, string> = {}) => {
  const data = new FormData();
  const fields = { name: 'Grace Turner', email: `grace${person}@example.com`, text: 'Two cars?' };
  for (const [name, value] of Object.entries({ ...fields, ...over })) data.set(name, value);
  return data;
};
const from = (ip?: string) =>
  mocks.headers.mockResolvedValue(
    new Headers({ host: 'rentals.example', ...(ip && { 'x-real-ip': ip }) }),
  );
const ask = (form = typed()) => askAction('harbor-homes', 'home', NOTHING, form);
const apply = (form = typed()) => applyAction('harbor-homes', 'home', NOTHING, form);
/** What is still to be done once the page has its answer. */
const later = async () => {
  for (const [work] of mocks.after.mock.calls) await work();
};

beforeEach(() => {
  vi.resetAllMocks();
  person++;
  from();
  mocks.home.mockResolvedValue(found);
  mocks.ask.mockResolvedValue('q1');
  mocks.mode.mockResolvedValue('live');
  mocks.link.mockResolvedValue('secret');
});
afterEach(() => vi.useRealTimers());

describe('asking about a home', () => {
  it('keeps the question and tells the landlord after the answer', async () => {
    const state = await ask();
    expect(state).toEqual({
      ...{ name: 'Grace Turner', email: `grace${person}@example.com`, phone: '' },
      ...{ text: 'Two cars?', attempt: 1, sent: true },
    });
    expect(mocks.home).toHaveBeenCalledWith('harbor-homes', 'home');
    expect(mocks.ask).toHaveBeenCalledWith(found.listing, expect.objectContaining({ attempt: 1 }));
    expect(mocks.tell).not.toHaveBeenCalled();
    await later();
    expect(mocks.tell).toHaveBeenCalledExactlyOnceWith('q1', { origin: 'http://rentals.example' });
  });

  it('is done as well when it was asked a moment ago, but tells nobody again', async () => {
    mocks.ask.mockResolvedValue(null);
    expect((await ask()).sent).toBe(true);
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it('says what is wrong and keeps what was typed', async () => {
    const state = await ask(typed({ name: '', text: '' }));
    expect(state.problems).toEqual({ name: 'Enter your name.', text: 'Write your question.' });
    expect(state).toMatchObject({ email: `grace${person}@example.com`, attempt: 1 });
    expect(state.sent).toBeUndefined();
    expect(mocks.home).not.toHaveBeenCalled();
    mocks.ask.mockRejectedValue(new ListingError('That’s too many questions for one day.'));
    expect(await ask()).toMatchObject({ error: 'That’s too many questions for one day.' });
    mocks.ask.mockRejectedValue(new Error('database'));
    await expect(ask()).rejects.toThrow('database');
  });

  it('is over once somebody has the home', async () => {
    for (const gone of [null, { landlord: found.landlord, home: null }]) {
      mocks.home.mockResolvedValue(gone);
      expect((await ask()).error).toBe('This home is no longer available.');
      expect((await apply()).error).toBe('This home is no longer available.');
    }
    expect(mocks.ask).not.toHaveBeenCalled();
    expect(mocks.link).not.toHaveBeenCalled();
  });

  it('lets a machine think that it worked', async () => {
    const spam = typed({ subject: 'Buy now' });
    expect((await ask(spam)).sent).toBe(true);
    expect((await apply(spam)).sent).toBe(true);
    expect(mocks.home).not.toHaveBeenCalled();
  });
});

describe('asking for the link to apply', () => {
  it('sends it after the answer, which says no more than that', async () => {
    const state = await apply();
    expect(state).toMatchObject({ sent: true, attempt: 1 });
    expect(state.mail).toBeUndefined();
    expect(mocks.link).not.toHaveBeenCalled();
    await later();
    expect(mocks.link).toHaveBeenCalledExactlyOnceWith(
      found,
      expect.objectContaining({ email: `grace${person}@example.com` }),
    );
  });

  it('is quiet about an email that failed', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.link.mockRejectedValue(new Error(`no route to grace${person}@example.com`));
    expect((await apply()).sent).toBe(true);
    await later();
    // Not who it was for.
    expect(warn.mock.calls).toEqual([['A link to apply could not be sent']]);
  });

  it('shows the email in a sandbox, which sends none', async () => {
    mocks.mode.mockResolvedValue('sandbox');
    expect(await apply()).toMatchObject({ sent: true, mail: '/apply/secret/email' });
    mocks.link.mockResolvedValue(null);
    expect((await apply()).mail).toBeUndefined();
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it('isn’t possible where no email can go out', async () => {
    mocks.mode.mockResolvedValue('off');
    expect(await apply()).toMatchObject({ error: 'You can’t apply here right now.' });
    expect(mocks.link).not.toHaveBeenCalled();
  });
});

describe('too many requests', () => {
  const TOO_MANY = 'Too many requests. Try again in a few minutes.';

  it('are stopped by email address, for both forms together', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-24T12:00:00Z'), toFake: ['Date'] });
    for (let time = 0; time < 5; time++) {
      expect((await ask()).sent).toBe(true);
      expect((await apply()).sent).toBe(true);
    }
    expect((await ask()).error).toBe(TOO_MANY);
    expect((await apply()).error).toBe(TOO_MANY);
    // Nobody else is in the way of them.
    expect((await ask(typed({ email: `owen${person}@example.com` }))).sent).toBe(true);
    vi.setSystemTime(new Date('2026-12-24T12:16:00Z'));
    expect((await ask()).sent).toBe(true);
  });

  it('are stopped by where they come from, as far as that is known', async () => {
    from('203.0.113.7');
    const others = (time: number) => typed({ email: `m${person}-${time}@example.com` });
    for (let time = 0; time < 10; time++) expect((await ask(others(time))).sent).toBe(true);
    expect((await ask(others(10))).error).toBe(TOO_MANY);
    from('203.0.113.8');
    expect((await ask(others(11))).sent).toBe(true);
    // Without a server in front everybody seems to come from the same place.
    from();
    for (let time = 20; time < 32; time++) expect((await ask(others(time))).sent).toBe(true);
  });
});
