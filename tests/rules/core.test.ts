import { describe, expect, it } from 'vitest';
import {
  buildingPlace,
  EVERYWHERE,
  filesProblem,
  leasePlace,
  placeOf,
  rulePath,
  whereOf,
} from '@/lib/rules/core';
import type { Renter } from '@/lib/rules/counts';
import { heardFrom, mailKey, mailKeys, toldOf, type MailRow } from '@/lib/rules/told';
import { ruleMail } from '@/lib/mail/messages';

const at = (time: string) => new Date(`2026-12-28T${time}Z`);

describe('where a rule counts', () => {
  it('is one word on a form', () => {
    for (const where of [
      { propertyId: null, leaseId: null },
      { propertyId: 'maple', leaseId: null },
      { propertyId: null, leaseId: 'cm4_x-1' },
    ])
      expect(whereOf(placeOf(where))).toEqual(where);
    expect([EVERYWHERE, buildingPlace('a'), leasePlace('b')]).toEqual([
      'all',
      'building:a',
      'lease:b',
    ]);
    for (const made of ['', 'All', 'home:1', 'lease:', 'lease:a b', 'building:a:b', 'x lease:1'])
      expect(whereOf(made)).toBeNull();
  });

  it('is found on a tenant’s page of their lease', () => {
    expect(rulePath('quiet')).toBe('/lease#rule-quiet');
    expect(rulePath('quiet', 'oak')).toBe('/lease?lease=oak#rule-quiet');
  });
});

it('takes papers and photos, up to five and not too large', () => {
  const file = (name: string, size = 1) => ({ name, size });
  const MB = 1024 * 1024;
  expect(filesProblem([])).toBeNull();
  expect(
    filesProblem(['a.PDF', 'b.docx', 'c.jpeg', 'd.png', 'e.heic'].map((name) => file(name))),
  ).toBeNull();
  expect(filesProblem(Array.from({ length: 6 }, () => file('a.pdf')))).toBe(
    'A rule can have up to 5 files.',
  );
  expect(filesProblem([file('a.exe')])).toBe('Choose a PDF, a Word file or a photo.');
  expect(filesProblem([file('Plan.pdf', 25 * MB + 1)])).toBe('Plan.pdf is larger than 25 MB.');
  expect(filesProblem([1, 2, 3].map((n) => file(`${n}.pdf`, 20 * MB)))).toBe(
    'Together, the files can have up to 50 MB.',
  );
});

describe('who knows of a rule', () => {
  const row = (eventKey: string, over: Partial<MailRow> = {}): MailRow => ({
    ...{ id: eventKey, eventKey, recipient: 'alex@example.test', status: 'ACCEPTED' },
    ...{ errorCode: null, sentAt: at('17:01:00') },
    ...over,
  });

  it('is what the latest email said', () => {
    const heard = (rows: MailRow[], live = true) =>
      heardFrom(rows, live)('quiet', 'alex@example.test');
    expect(mailKeys({ id: 'quiet', version: 2 })).toEqual([
      ...['rule:quiet:1', 'rule:quiet:1:off', 'rule:quiet:2', 'rule:quiet:2:off'],
    ]);
    const [one, off, two] = mailKeys({ id: 'quiet', version: 2 }).map((key) => row(key));
    expect(heard([])).toBeUndefined();
    expect(heard([one])).toMatchObject({ version: 1, gone: false });
    for (const rows of [
      [one, off],
      [off, one],
    ])
      expect(heard(rows)).toMatchObject({ version: 1, gone: true });
    expect(heard([two, off, one])).toMatchObject({ version: 2, gone: false });
    // One that failed has told nobody.
    expect(heard([one, { ...two, status: 'FAILED' }])).toMatchObject({ version: 1 });
    expect(heard([{ ...one, status: 'RECORDED' }])).toBeUndefined();
    expect(heard([{ ...one, status: 'RECORDED' }], false)).toMatchObject({ version: 1 });
    expect(heardFrom([one], true)('quiet', 'dana@example.test')).toBeUndefined();
  });

  const renter = (name: string, over: Partial<Renter> = {}): Renter => ({
    ...{ id: name, name, email: `${name.toLowerCase()}@example.test`, user: null },
    ...{ emailRemindersEnabled: true, since: at('00:00:00'), signedAt: null },
    ...over,
  });
  const rule = { version: 2, told: 2, noticedAt: at('17:00:00'), changedAt: at('17:00:00') };
  /** Where the emails are, who has none, and whether another would help. */
  const says = (rows: MailRow[], renters: Renter[], minutes = 5, over = {}) => {
    const { mail, missed, again } = toldOf(
      { ...rule, ...over },
      renters,
      rows,
      new Date(at('17:00:00').getTime() + minutes * 60_000),
    );
    return [
      typeof mail === 'object' && mail ? mail.state : mail,
      ...(missed ? [missed] : []),
      ...(again ? ['again'] : []),
    ];
  };
  const key = mailKey('quiet', 2);
  const [alex, dana] = [renter('Alex'), renter('Dana')];
  const toDana = { recipient: 'dana@example.test' };

  it('is said until everybody has their email', () => {
    expect(says([], [alex, dana])).toEqual(['soon']);
    expect(says([row(key)], [alex, dana])).toEqual(['soon']);
    expect(says([row(key), row(key, toDana)], [alex, dana])).toEqual(['sent']);
    // Hours later, nothing is on its way any more.
    expect(says([row(key)], [alex, dana], 180)).toEqual(['sent', 'Dana', 'again']);
    expect(says([], [alex, dana], 180)).toEqual(['none', 'Alex and Dana', 'again']);
    expect(says([row(key), row(key, { ...toDana, status: 'FAILED' })], [alex, dana])).toEqual([
      ...['sent', 'Dana', 'again'],
    ]);
    const failed = row(key, { status: 'FAILED', errorCode: 'SMTP_UNREACHABLE' });
    expect(says([failed], [alex])).toEqual(['failed', 'Alex', 'again']);
    // It is about to be tried again, unless the address itself is wrong.
    const before = { sentAt: at('16:30:00') };
    expect(says([{ ...failed, ...before }], [alex])).toEqual(['soon']);
    const wrong = { ...failed, errorCode: 'SMTP_RECIPIENT' };
    expect(says([wrong], [alex])).toEqual(['failed', 'Alex']);
    expect(says([{ ...wrong, ...before }], [alex])).toEqual(['none', 'Alex']);
    expect(says([row(key, { status: 'RECORDED' })], [alex])).toEqual(['kept']);
    expect(says([row(key, { status: 'UNCERTAIN' })], [alex])).toEqual(['unsure']);
  });

  it('leaves out who has read it before signing, and names whom no email reaches', () => {
    const signed = renter('Kim', { signedAt: at('18:00:00'), since: at('18:00:00') });
    expect(says([row(key)], [alex, signed], 180)).toEqual(['sent']);
    const brought = renter('Noor', { since: at('18:00:00') });
    expect(says([row(key)], [alex, brought])).toEqual(['sent', 'Noor', 'again']);
    const without = renter('Sam', { email: null });
    expect(says([], [alex, without])).toEqual(['soon', 'Sam']);
    const twice = [renter('Lee', { email: null }), renter('Lee', { email: null })];
    expect(says([], twice, 180)).toEqual(['none', 'Lee']);
    const many = ['Ann', 'Bea', 'Cy', 'Di'].map((name) => renter(name, { email: null }));
    expect(says([], many.slice(1), 180)).toEqual(['none', 'Bea, Cy, and Di']);
    expect(says([], many, 180)).toEqual(['none', 'Ann, Bea, and 2 others']);
  });

  it('is nobody where nobody was told what it says now', () => {
    expect(says([], [alex], 5, { told: 1 })).toEqual(['none', 'again']);
    expect(says([], [alex], 5, { told: 0, noticedAt: null })).toEqual(['none', 'again']);
    expect(says([], [renter('Sam', { email: null })], 5, { told: 0 })).toEqual(['none']);
    // Nobody lives there, or all of them have read it.
    expect(says([], [], 5, { told: 0 })).toEqual([null]);
    expect(says([], [])).toEqual([null]);
  });
});

it('writes an email that says all of it', () => {
  const mail = (over: Partial<Parameters<typeof ruleMail>[0]> = {}) =>
    ruleMail({
      ...{ what: 'new', title: 'Quiet hours', text: ['No loud music.'], where: 'Maple Court' },
      ...{ startsOn: new Date('2027-01-27'), files: [], path: '/lease#rule-quiet' },
      ...{ name: 'Alex Rivera', origin: 'https://rent.example.test', from: 'Harbor Homes' },
      ...over,
    });
  expect(mail()).toMatchObject({
    subject: 'New house rule: Quiet hours',
    text: ['No loud music.'],
    facts: [
      { label: 'Applies to', value: 'Maple Court' },
      { label: 'From', value: 'January 27, 2027' },
    ],
    action: { label: 'Read rule', url: 'https://rent.example.test/lease#rule-quiet' },
  });
  expect(mail().note).toBeUndefined();
  expect(mail({ files: ['Plan.pdf', 'Yard.jpg'] }).facts!.at(-1)).toEqual({
    label: 'Files',
    value: 'Plan.pdf, Yard.jpg',
  });
  expect(mail({ files: ['Plan.pdf', 'Yard.jpg'], origin: null })).toMatchObject({
    note: 'To get the files, reply to this email.',
  });
  expect((['here', 'changed', 'removed'] as const).map((what) => mail({ what }).subject)).toEqual([
    'House rule: Quiet hours',
    'House rule changed: Quiet hours',
    'House rule removed: Quiet hours',
  ]);
  const gone = mail({ what: 'removed', files: ['Plan.pdf'] });
  expect(gone).toMatchObject({
    text: ['This rule no longer applies.'],
    action: { label: 'View lease' },
  });
  expect(gone.facts).toBeUndefined();
});
