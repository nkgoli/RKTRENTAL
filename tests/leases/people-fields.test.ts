import { describe, expect, it } from 'vitest';
import {
  canLeave,
  parseNewPerson,
  readDay,
  readFollows,
  staleFor,
  type PeopleView,
} from '@/lib/leases/people-fields';

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
};
const d = (day: string) => new Date(`${day}T00:00:00.000Z`);

describe('what is signed under a lease', () => {
  const signed = { people: ['alex', 'casey'], signing: 'signed', signers: ['alex', 'casey'] };
  const under = { ...signed, signing: 'signed' } as const;

  it('holds for exactly those who signed it, in any order', () => {
    expect(staleFor(under, ['casey', 'alex'])).toBeNull();
    for (const others of [['alex'], ['alex', 'robin'], ['alex', 'casey', 'robin'], []])
      expect(staleFor(under, others)).toBe('signed');
    // Not everyone has signed: it has to be sent again. And nothing can go stale that isn't there.
    expect(staleFor({ ...under, signing: 'sent' }, ['alex'])).toBe('sent');
    expect(staleFor({ ...under, signing: null, signers: [] }, ['alex'])).toBeNull();
  });
});

describe('who can have moved out', () => {
  const view: PeopleView = {
    ...{ today: '2027-03-10', start: '2026-12-01', last: null, started: true },
    ...{ people: ['alex', 'casey'], signing: null, signers: [], renters: [], later: [] },
  };
  const casey = { id: 'casey', name: 'Casey Rivera', since: '2027-03-10', left: null };

  it('has moved in, and leaves somebody behind', () => {
    const one = { ...casey, autopay: false };
    expect(canLeave(view, one)).toBe(true);
    expect(canLeave(view, { ...one, since: '2027-03-11' })).toBe(false);
    expect(canLeave(view, { ...one, left: '2027-03-10' })).toBe(false);
    expect(canLeave({ ...view, started: false }, one)).toBe(false);
    expect(canLeave({ ...view, people: ['casey'] }, one)).toBe(false);
  });
});

describe('the forms for the people of a lease', () => {
  it('take a tenant there is, or a new one', () => {
    expect(parseNewPerson(form({ tenant: 'robin', joined: '2027-03-15' }))).toEqual({
      ok: true,
      data: { known: 'robin', joined: d('2027-03-15') },
    });
    const typed = { name: ' Robin  Hale ', email: 'Robin@Example.test', phone: '' };
    expect(parseNewPerson(form({ ...typed, joined: '2027-03-15' }))).toMatchObject({
      ok: true,
      data: { person: { email: 'robin@example.test', phone: null }, joined: d('2027-03-15') },
    });
  });

  it('say what is missing beside each field', () => {
    expect(parseNewPerson(form({ name: '', email: 'robin', phone: '', joined: '' }))).toEqual({
      ok: false,
      problems: {
        name0: 'Enter a name.',
        email0: expect.any(String),
        joined: 'Enter a valid date.',
      },
    });
    expect(parseNewPerson(form({ joined: '2027-03-15' }))).toEqual({
      ...{ ok: false, problems: { name0: 'Enter a name.' } },
    });
  });

  it('take only days there are', () => {
    const problems = {};
    expect(readDay(form({ left: '2027-02-28' }), 'left', problems)).toEqual(d('2027-02-28'));
    expect(problems).toEqual({});
    expect(readDay(form({ left: '2027-02-30' }), 'left', problems)).toBeUndefined();
    expect(readDay(form({}), 'joined', problems)).toBeUndefined();
    expect(problems).toEqual({ left: 'Enter a valid date.', joined: 'Enter a valid date.' });
  });

  it('ask about the signatures unless somebody has said it', () => {
    expect(readFollows(form({}))).toEqual({ next: false, signatures: 'ask' });
    expect(readFollows(form({ next: 'on', signatures: 'keep' }))).toEqual({
      ...{ next: true, signatures: 'keep' },
    });
    expect(readFollows(form({ signatures: 'again' })).signatures).toBe('again');
    expect(readFollows(form({ signatures: 'whatever' })).signatures).toBe('ask');
  });
});
