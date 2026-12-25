import { describe, expect, it } from 'vitest';
import {
  inviteMail,
  leaseEndMail,
  offerMail,
  ownerInviteMail,
  rentDueMail,
  rentLateMail,
  repairMail,
  signedMail,
  signMail,
  testMail,
} from '@/lib/mail/messages';

const lease = {
  place: 'Maple Court · Unit 2A',
  term: 'Jan 1, 2027 – Nov 30, 2027',
  tenants: 'Alex Wu and Sam Lee',
};
const from = { manager: 'Jordan Mills', from: 'Harbor Homes' };
const asked = (over: Partial<Parameters<typeof signMail>[0]> = {}) =>
  signMail({
    ...from,
    ...lease,
    name: 'Alex Wu',
    signsFor: null,
    kind: 'first',
    opensLogin: false,
    email: 'alex@example.test',
    url: 'https://rentals.example/sign/leases/lease',
    ...over,
  });

describe('a lease to sign', () => {
  it('reads as the tenant’s own lease', () => {
    expect(asked()).toMatchObject({
      subject: 'Your lease for Maple Court · Unit 2A is ready to sign',
      heading: 'Your lease is ready to sign',
      text: ['Jordan Mills sent you your lease. Read it and sign it online.'],
      facts: [
        { label: 'Home', value: lease.place },
        { label: 'Term', value: lease.term },
      ],
      note: 'Sign in with alex@example.test.',
      from: 'Harbor Homes',
    });
  });

  it('tells the landlord whose lease it is, and whom they sign for when it is not themselves', () => {
    const owner = asked({ name: 'Olive Owner', signsFor: 'Olive Owner' });
    expect(owner).toMatchObject({
      subject: 'The lease for Maple Court · Unit 2A is ready to sign',
      heading: 'A lease is ready to sign',
      text: ['Jordan Mills sent you a lease. Read it and sign it online.'],
    });
    expect(owner.facts).toContainEqual({ label: 'Tenant', value: 'Alex Wu and Sam Lee' });
    const { text } = asked({ name: 'Olive Owner', signsFor: 'Harbor Homes LLC' });
    expect(text[0]).toContain('sign it for Harbor Homes LLC online');
  });

  it('says when it replaces an earlier one, and when it only reminds', () => {
    expect(asked({ kind: 'updated' })).toMatchObject({
      subject: 'Your updated lease for Maple Court · Unit 2A is ready to sign',
      text: [expect.stringContaining('This version replaces the one before.')],
    });
    expect(asked({ kind: 'reminder' })).toMatchObject({
      subject: 'Reminder: your lease for Maple Court · Unit 2A is ready to sign',
      text: ['Your lease still needs your signature.'],
    });
    expect(asked({ kind: 'reminder', signsFor: 'Harbor Homes LLC' }).text).toEqual([
      'This lease still needs your signature for Harbor Homes LLC.',
    ]);
  });

  it('treats a link that opens an account as private', () => {
    expect(asked().action?.private).toBe(false);
    const first = asked({ opensLogin: true });
    expect(first.action?.private).toBe(true);
    expect(first.note).toBe(
      'You’ll choose a password first. This link is only for you. It works once, for 7 days.',
    );
  });
});

it('invites a tenant with or without a home', () => {
  const invite = { ...from, name: 'Alex Wu', url: 'https://rentals.example/welcome/secret' };
  expect(inviteMail({ ...invite, place: lease.place })).toMatchObject({
    subject: 'Your login for Maple Court · Unit 2A',
    facts: [{ label: 'Home', value: lease.place }],
    action: { label: 'Choose a password', private: true },
  });
  expect(inviteMail({ ...invite, place: null })).toMatchObject({
    subject: 'Your login for Harbor Homes',
    facts: [],
  });
});

it('invites an owner to what is theirs, one property or many', () => {
  const invite = (...homes: string[]) =>
    ownerInviteMail({
      ...from,
      name: 'Olive Tran',
      url: 'https://rentals.example/welcome/secret',
      homes,
    });
  expect(invite('Maple Court')).toMatchObject({
    subject: 'Your login for Maple Court',
    heading: 'Set up your login',
    text: [
      'Jordan Mills invited you to RocketRental, to read and sign the leases for your property.',
    ],
    facts: [{ label: 'Property', value: 'Maple Court' }],
    action: { label: 'Choose a password', private: true },
    from: 'Harbor Homes',
  });
  const many = invite('Ash', 'Birch', 'Cedar', 'Dogwood', 'Elm');
  expect(many.subject).toBe('Your login for Harbor Homes');
  expect(many.text[0]).toContain('the leases for your properties.');
  expect(many.facts).toEqual([{ label: 'Properties', value: 'Ash, Birch, Cedar and 2 more' }]);
  // Before anything is theirs, the email names only who invites them.
  expect(invite()).toMatchObject({ subject: 'Your login for Harbor Homes', facts: [] });
});

it('tells everyone once a lease is signed', () => {
  const done = { ...lease, from: 'Harbor Homes', name: 'Alex Wu', url: 'https://x.example/' };
  expect(signedMail({ ...done, yours: true })).toMatchObject({
    subject: 'Your lease for Maple Court · Unit 2A is signed',
    heading: 'Everyone has signed',
    text: ['Your lease is complete.'],
  });
  const manager = signedMail({ ...done, yours: false });
  expect(manager.subject).toBe('The lease for Maple Court · Unit 2A is signed');
  expect(manager.facts).toContainEqual({ label: 'Tenant', value: 'Alex Wu and Sam Lee' });
});

it('shows a manager what an email looks like', () => {
  const url = 'https://rentals.example';
  expect(testMail({ name: 'Jordan Mills', url, from: 'Harbor Homes' })).toMatchObject({
    subject: 'Test email from RocketRental',
    heading: 'Your email works',
    action: { label: 'Open RocketRental', url },
  });
});

describe('emails that go out by themselves', () => {
  const reader = { name: 'Alex Wu', origin: 'https://rentals.example', from: 'Harbor Homes' };
  const day = (value: string) => new Date(`${value}T00:00:00Z`);
  const due = day('2027-01-15');

  it('say what rent is due, when and how much', () => {
    const mail = { ...reader, place: lease.place, due, amount: '$1,850' };
    expect(rentDueMail({ ...mail, more: false })).toMatchObject({
      subject: 'Rent for Maple Court · Unit 2A is due January 15',
      heading: 'Rent is due January 15',
      text: ['Your January rent is due on January 15.'],
      facts: [
        { label: 'Home', value: lease.place },
        { label: 'To pay', value: '$1,850' },
        { label: 'Due', value: 'January 15, 2027' },
      ],
      action: { label: 'Pay rent', url: 'https://rentals.example/pay' },
      footer: expect.stringContaining('Email notices'),
    });
    expect(rentDueMail({ ...mail, more: true }).text).toEqual([
      'Your January rent and other charges are due on January 15.',
    ]);
    // Where a late fee comes by itself, it says how much and after which day.
    const fee = { amount: '$75', after: day('2027-01-20') };
    expect(rentDueMail({ ...mail, more: false, fee }).facts?.at(-1)).toEqual({
      label: 'Late fee',
      value: '$75 after January 20, 2027',
    });
  });

  it('say what is unpaid once rent is late, and ask for an answer if it is not', () => {
    const mail = { ...reader, place: lease.place, due, amount: '$2,000' };
    expect(rentLateMail({ ...mail, more: false })).toMatchObject({
      subject: 'Rent for Maple Court · Unit 2A is late',
      text: ['It was due on January 15, and $2,000 is unpaid.'],
      note: 'Already paid? Reply to this email.',
    });
    expect(rentLateMail({ ...mail, more: true }).text[0]).toContain(
      '$2,000 is unpaid, including earlier charges and fees.',
    );
    const text = (more: boolean) => rentLateMail({ ...mail, more, fee: '$75' }).text;
    expect(text(false)).toEqual([
      'It was due on January 15, and $2,000 is unpaid, including the late fee of $75.',
    ]);
    expect(text(true)[0]).toContain(', including the late fee of $75 and earlier charges.');
  });

  it('say how far a repair is, in the words of the tenant’s own page', () => {
    const at = (status: Parameters<typeof repairMail>[0]['status'], vendor: string | null = null) =>
      repairMail({
        ...reader,
        place: lease.place,
        requestId: 'leak',
        title: 'Leaking tap',
        status,
        vendor,
      });
    expect(at('ASSIGNED', 'Bright Plumbing')).toMatchObject({
      subject: 'Repair scheduled: Leaking tap',
      heading: 'Your repair is scheduled',
      text: ['Bright Plumbing will take care of it.'],
      facts: expect.arrayContaining([
        { label: 'Repair', value: 'Leaking tap' },
        { label: 'Vendor', value: 'Bright Plumbing' },
      ]),
      action: { label: 'View repair', url: 'https://rentals.example/repairs#request-leak' },
    });
    expect(at('ASSIGNED').text).toEqual(['Someone will take care of it.']);
    // Who did it no longer matters once it is over.
    expect(at('DONE', 'Bright Plumbing').facts).toHaveLength(2);
    expect(
      ['NEW', 'IN_PROGRESS', 'DONE', 'CANCELLED'].map((status) => at(status as 'NEW').subject),
    ).toEqual([
      'Repair open again: Leaking tap',
      'Repair in progress: Leaking tap',
      'Repair done: Leaking tap',
      'Repair cancelled: Leaking tap',
    ]);
  });

  it('say that a lease ends, and what happens without a new one', () => {
    const mail = { ...reader, place: lease.place, ends: day('2027-01-31') };
    const ending = leaseEndMail({ ...mail, continues: false });
    expect(ending.subject).toBe('Your lease for Maple Court · Unit 2A ends January 31');
    expect(ending.text).toEqual(['Reply to this email if you want to renew or plan to move out.']);
    expect(leaseEndMail({ ...mail, continues: true }).text).toContain(
      'Without a new lease, it goes on month to month.',
    );
  });

  it('have the color of what they are about', () => {
    const mail = { ...reader, place: lease.place };
    const rent = { ...mail, due, amount: '$1,850', more: false };
    const repair = { ...mail, requestId: 'leak', title: 'Leaking tap', vendor: null };
    const next = { rent: '$1,895', starts: due, ends: day('2028-01-14'), again: false };
    expect(rentDueMail(rent).mark).toBe('soon');
    expect(rentLateMail(rent).mark).toBe('late');
    expect(repairMail({ ...repair, status: 'ASSIGNED' }).mark).toBe('fix');
    expect(leaseEndMail({ ...mail, ends: due, continues: false }).mark).toBe('ends');
    expect(offerMail({ ...mail, ...from, ...next }).mark).toBe('ends');
    expect(asked().mark).toBeUndefined();
  });

  it('have no button and no switch for somebody without a login', () => {
    const mail = rentDueMail({
      ...reader,
      origin: null,
      place: lease.place,
      due,
      amount: '$1,850',
      more: false,
    });
    expect(mail).not.toHaveProperty('action');
    expect(mail).not.toHaveProperty('footer');
  });
});
