import { describe, expect, it } from 'vitest';
import { inviteMail, ownerInviteMail, signedMail, signMail, testMail } from '@/lib/mail/messages';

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
    expect(asked().action.private).toBe(false);
    const first = asked({ opensLogin: true });
    expect(first.action.private).toBe(true);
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
