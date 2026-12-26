import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fateOf } from '@/components/messages/Conversation';
import { daysOf, joined } from '@/components/messages/groups';
import { post } from '@/components/messages/sending';
import { dayOf, momentOf, shortTime } from '@/components/messages/when';
import { said, talker, team } from './served';

vi.mock('next/navigation', () => ({}));

describe('messages in groups', () => {
  const at = (time: string) => ({ at: `2026-12-24T${time}:00.000Z` });
  const groups = (...messages: ReturnType<typeof said>[]) =>
    daysOf(messages, (moment) => moment.slice(0, 10)).map((day) => [
      day.key,
      ...day.groups.map(({ by, said }) => `${by}: ${said.map(({ text }) => text).join(' ')}`),
    ]);

  it('hold what one person wrote without a break', () => {
    expect(
      groups(
        said(1, 'a', at('10:00')),
        said(2, 'b', at('10:04')),
        // Five minutes after the last one, not after the first.
        said(3, 'c', at('10:08')),
        said(4, 'd', at('10:13')),
        said(5, 'e', { ...at('10:14'), ...team }),
        said(6, 'f', { ...at('10:15'), ...team, mine: true }),
        said(7, 'g', { ...at('10:16'), by: 'Sam Reed' }),
      ),
    ).toEqual([
      [
        '2026-12-24',
        'Kim Lee: a b c',
        'Kim Lee: d',
        'Jordan Mills: e',
        'Jordan Mills: f',
        'Sam Reed: g',
      ],
    ]);
  });

  it('end with the day', () => {
    expect(
      groups(said(1, 'a', at('23:59')), said(2, 'b', { at: '2026-12-25T00:01:00.000Z' })),
    ).toEqual([
      ['2026-12-24', 'Kim Lee: a'],
      ['2026-12-25', 'Kim Lee: b'],
    ]);
    expect(groups()).toEqual([]);
  });
});

describe('what is there of a conversation and what has arrived', () => {
  const part = (from: number, to: number, text = 'old') =>
    Array.from({ length: to - from + 1 }, (_, index) => said(from + index, text));
  const numbers = (known: [number, number] | null, arrived: [number, number] | null) =>
    joined(known ? part(...known) : [], arrived ? part(...arrived, 'new') : []).map(
      ({ number, text }) => (text === 'new' ? `${number}*` : `${number}`),
    );

  it('are one, without a gap', () => {
    expect(numbers([1, 3], [3, 5])).toEqual(['1', '2', '3*', '4*', '5*']);
    expect(numbers([1, 2], [3, 4])).toEqual(['1', '2', '3*', '4*']);
    // Asked for: what stood before it.
    expect(numbers([4, 6], [1, 3])).toEqual(['1*', '2*', '3*', '4', '5', '6']);
    expect(numbers([1, 6], [3, 4])).toEqual(['1', '2', '3*', '4*', '5', '6']);
    expect(numbers(null, [1, 2])).toEqual(['1*', '2*']);
    expect(numbers([1, 2], null)).toEqual(['1', '2']);
    expect(numbers(null, null)).toEqual([]);
  });

  it('are only the later part where something between them is missing', () => {
    expect(numbers([1, 3], [60, 62])).toEqual(['60*', '61*', '62*']);
    expect(numbers([60, 62], [1, 3])).toEqual(['60', '61', '62']);
  });
});

describe('days and times', () => {
  // By the clock of whoever reads: written here without a time zone.
  const now = new Date('2026-12-24T09:00:00');
  const at = (local: string) => new Date(local).toISOString();
  it.each([
    ['2026-12-24T08:05:00', '8:05 AM', 'Today'],
    ['2026-12-23T23:59:00', 'Yesterday', 'Yesterday'],
    ['2026-12-22T12:00:00', 'Tuesday', 'Tue, Dec 22'],
    ['2026-12-18T12:00:00', 'Friday', 'Fri, Dec 18'],
    ['2026-12-17T12:00:00', 'Dec 17', 'Thu, Dec 17'],
    ['2025-12-31T12:00:00', 'Dec 31, 2025', 'Dec 31, 2025'],
    // Written a moment ago, by a clock that is ahead of theirs.
    ['2026-12-24T09:01:00', '9:01 AM', 'Today'],
  ])('%s is %s in a list and %s above a day', (local, short, day) => {
    expect(shortTime(at(local), now)).toBe(short);
    expect(dayOf(at(local), now)).toBe(day);
  });

  it('are one where they stand alone', () => {
    expect(momentOf(at('2026-12-23T16:30:00'), now)).toBe('Yesterday, 4:30 PM');
  });

  it('count nights, not hours, when the clocks change', () => {
    const monday = new Date('2026-11-02T00:30:00');
    expect(dayOf(at('2026-11-01T00:15:00'), monday)).toBe('Yesterday');
    expect(dayOf(at('2026-10-31T23:45:00'), monday)).toBe('Sat, Oct 31');
  });
});

describe('what became of a message', () => {
  const failed = {
    state: 'failed',
    at: '2026-12-24T15:00:00.000Z',
    id: 'e',
    problem: 'refused',
  } as const;
  it('is what the landlord most needs to know', () => {
    const kim = (over = {}) => talker('Kim Lee', over);
    const sam = (over = {}) => talker('Sam Reed', over);
    expect(fateOf([kim({ seen: 4 }), sam({ seen: 5 })], 4)).toEqual({ text: 'Seen' });
    expect(fateOf([kim({ seen: 3 }), sam({ seen: 4, mail: failed })], 4)).toEqual({
      text: 'Seen by Sam',
    });
    const trouble = fateOf([kim(), sam({ reach: 'email', mail: failed })], 4);
    expect(trouble.bad).toBe(true);
    expect(trouble.text).toContain('Sam');
    expect(fateOf([kim({ reach: 'none' })], 1)).toEqual({ text: 'Not delivered', bad: true });
    expect(fateOf([kim(), sam({ reach: 'none' })], 1)).toEqual({ text: 'Sent' });
    // A sandbox shows what it would have sent, where nothing else reaches them.
    const kept = { state: 'kept' as const, at: '2026-12-24T10:00:00.000Z', id: 'mail-1' };
    expect(fateOf([sam({ reach: 'email', mail: kept })], 1).kept).toEqual({
      mail: kept,
      name: 'Sam',
    });
    expect(fateOf([kim(), sam({ reach: 'email', mail: kept })], 1)).toEqual({ text: 'Sent' });
  });
});

describe('sending', () => {
  const answer = (status: number, body: unknown) => ({ status, json: async () => body });
  const fetch = vi.fn();
  beforeEach(() => vi.stubGlobal('fetch', fetch.mockReset()));
  afterEach(() => vi.unstubAllGlobals());
  const file = (ready: Promise<File>) => ({
    key: 'f',
    name: 'a.pdf',
    size: 1,
    photo: false,
    ready,
  });
  const draft = { key: 'k', text: 'Hello', files: [] };

  it('hands over the text, the files and where it goes', async () => {
    fetch.mockResolvedValue(answer(201, { id: 'm1' }));
    const pdf = new File(['%PDF'], 'a.pdf', { type: 'application/pdf' });
    const files = [file(Promise.resolve(pdf))];
    expect(await post({ building: 'maple' }, { ...draft, files })).toEqual({ id: 'm1' });
    const [address, { method, body }] = fetch.mock.calls[0] as [
      string,
      { method: string; body: FormData },
    ];
    expect([address, method]).toEqual(['/api/messages', 'POST']);
    expect(
      [...body.entries()].map(([name, value]) => [
        name,
        value instanceof File ? value.name : value,
      ]),
    ).toEqual([
      ['building', 'maple'],
      ['key', 'k'],
      ['text', 'Hello'],
      ['file', 'a.pdf'],
    ]);
  });

  it('says why it was refused, and that nobody knows after a fault', async () => {
    fetch.mockResolvedValueOnce(answer(409, { error: 'Nobody lives there right now.' }));
    expect(await post({ with: 'kim' }, draft)).toEqual({ error: 'Nobody lives there right now.' });
    fetch.mockResolvedValueOnce(answer(502, 'Bad gateway'));
    expect(await post({ with: 'kim' }, draft)).toEqual({ error: null });
    fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await post({ with: 'kim' }, draft)).toEqual({ error: null });
    // Something in between answers with a page of its own.
    fetch.mockResolvedValueOnce({ status: 200, json: async () => JSON.parse('<html>') });
    expect(await post({ with: 'kim' }, draft)).toEqual({ error: null });
  });
});
