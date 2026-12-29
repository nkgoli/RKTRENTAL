import { describe, expect, it } from 'vitest';
import { mailHtml, mailText } from '@/lib/mail/layout';
import {
  applicationMail,
  appliedMail,
  applyMail,
  autopayDueMail,
  autopayFailedMail,
  autopayMoreMail,
  autopayOffMail,
  autopayOnMail,
  autopayPaidMail,
  conditionMail,
  depositDueMail,
  depositMail,
  emailChangedMail,
  emailCodeMail,
  inviteMail,
  leaseEndMail,
  messageMail,
  newRepairMail,
  offerMail,
  offerWithdrawnMail,
  ownerInviteMail,
  passwordChangedMail,
  questionMail,
  rentDueMail,
  rentLateMail,
  repairCommentMail,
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

describe('emails about what somebody signs in with', () => {
  const name = 'Jordan Mills';
  const url = 'https://rentals.example/recover/secret';

  it('ask whose an email is, and name nobody to whoever else has it', () => {
    const mail = emailCodeMail({ code: '042042' });
    expect(mail).toMatchObject({ subject: 'Confirm your new email', code: '042042' });
    expect(mail).not.toHaveProperty('name');
    const text = mailText(mail);
    expect(text).toContain('It works for 15 minutes.');
    expect(text).toContain('If you didn’t ask for it, ignore this email.');
    expect(mail.subject).not.toContain('042042');
  });

  it('say what has changed, and what to do if it was somebody else', () => {
    const changed = emailChangedMail({ name, email: 'jordan@new.example', url });
    expect(mailText(changed)).toBe(
      [
        'Hello Jordan Mills,',
        'You sign in to RocketRental with jordan@new.example from now on.',
        `Take back my email:\n${url}`,
        'If this wasn’t you, take it back and choose a new password. The link works once, for 7 days.',
        'RocketRental',
      ].join('\n\n'),
    );
    expect(mailText(changed, { keepLink: false })).not.toContain('secret');
    const told = mailText(emailChangedMail({ name, email: 'jordan@new.example' }));
    expect(told).toContain('If this wasn’t you, somebody else knows your password.');
    expect(told).not.toMatch(/link|undefined|Take back/);

    const password = passwordChangedMail({ name, url: 'https://rentals.example/recover' });
    expect(password).toMatchObject({
      subject: 'Your password was changed',
      action: { label: 'Reset password', url: 'https://rentals.example/recover' },
    });
    expect(mailText(password)).toContain('If this wasn’t you, reset it right away.');
  });
});

describe('emails about a home that is offered', () => {
  const home = '1 Maple St, Unit 3A';
  const url = 'https://rentals.example/apply/secret';
  const until = new Date('2027-01-02T12:00:00.000Z');

  it('bring the link to apply, by name only to those the landlord invited', () => {
    const asked = applyMail({ home, url, until, from: 'Harbor Homes' });
    expect(asked).toMatchObject({
      subject: 'Apply for 1 Maple St, Unit 3A',
      text: ['Here is the link you asked for. It takes a few minutes.'],
      action: { label: 'Start application', url, private: true },
      note: expect.stringMatching(/^This link is only for you\. It works until January 2, 2027\./),
    });
    expect(asked.note).toMatch(/If you didn’t ask for it, ignore this email\.$/);
    expect(mailText(asked)).toMatch(/^Hello,\n/);
    const invited = applyMail({ home, url, until, from: 'Harbor Homes', invited: 'Grace Turner' });
    expect(invited.text).toEqual([`You’re invited to apply for ${home}. It takes a few minutes.`]);
    expect(invited.note).toMatch(/If you didn’t expect this, contact the property manager\.$/);
    expect(mailText(invited)).toMatch(/^Hello Grace Turner,\n/);
    // The copy that is kept leads nobody into it.
    expect(mailText(asked, { keepLink: false })).not.toContain('secret');
  });

  it('tell whoever asks again that their application arrived', () => {
    const on = new Date('2026-12-20T12:00:00.000Z');
    const mail = appliedMail({ home, on, from: 'Harbor Homes' });
    expect(mail).toMatchObject({
      heading: 'You have applied already',
      text: ['Your application for 1 Maple St, Unit 3A arrived on December 20, 2026.'],
      note: 'If this wasn’t you, ignore this email.',
    });
    expect(mail.action).toBeUndefined();
  });

  it('bring the landlord a question with all it takes to answer', () => {
    const asked = {
      ...{ who: 'Grace <b>Turner</b>', email: 'grace@example.com', phone: '(512) 555-0188' },
      ...{ text: 'Is there room for two cars?\n\nWe have a dog.', home: 'Maple Court 3A' },
      url: 'https://rentals.example/leasing?home=unit',
    };
    const mail = questionMail(asked);
    expect(mail).toMatchObject({
      subject: 'Question about Maple Court 3A',
      text: ['Is there room for two cars?', 'We have a dog.'],
      facts: [
        { label: 'Email', value: 'grace@example.com' },
        { label: 'Phone', value: '(512) 555-0188' },
      ],
      action: { label: 'Open', url: asked.url },
    });
    // Anybody can write these. In the email they are words and nothing else.
    expect(mailHtml(mail)).not.toContain('<b>');
    expect(questionMail({ ...asked, phone: null }).facts).toHaveLength(1);
  });

  it('say who applied, as text alone too', () => {
    const mail = applicationMail({
      ...{ who: 'Grace Turner', home: 'Maple Court 3A' },
      url: 'https://rentals.example/leasing?home=unit',
    });
    expect(mail.subject).toBe('New application for Maple Court 3A');
    expect(mailText(mail)).toBe(
      [
        ...['Hello,', 'Grace Turner applied for Maple Court 3A.'],
        ...['Review:\nhttps://rentals.example/leasing?home=unit', 'RocketRental'],
      ].join('\n\n'),
    );
  });
});

describe('emails about how a home was', () => {
  const told = (over: Partial<Parameters<typeof conditionMail>[0]> = {}) =>
    conditionMail({
      ...{ name: 'Alex Rivera', place: 'Maple Court 4B', from: 'Harbor Homes' },
      ...{ origin: 'https://rentals.example', path: '/condition?lease=l1&at=move-in' },
      ...{ who: 'Jordan Mills', at: 'Move-in', amount: '12 photos, 3 notes' },
      ...{ both: false, landlord: false, ...over },
    });

  it('ask the other side to look at it', () => {
    expect(told()).toMatchObject({
      subject: 'Move-in condition of Maple Court 4B',
      heading: 'Check the move-in condition',
      name: 'Alex Rivera',
      text: [
        'Jordan Mills confirmed it. Look at the photos and notes, add what is missing, and confirm it as well.',
      ],
      facts: [
        { label: 'Home', value: 'Maple Court 4B' },
        { label: 'Move-in', value: '12 photos, 3 notes' },
      ],
      action: { label: 'Review', url: 'https://rentals.example/condition?lease=l1&at=move-in' },
      footer: expect.stringContaining('Email notices'),
      mark: 'soon',
      from: 'Harbor Homes',
    });
  });

  it('say when both have confirmed it', () => {
    const done = told({
      ...{ who: 'Alex Rivera', at: 'Move-out', both: true, landlord: true, name: 'Jordan Mills' },
      path: '/leases/l1/condition?at=move-out',
    });
    expect(done).toMatchObject({
      subject: 'Move-out condition of Maple Court 4B',
      heading: 'Move-out condition confirmed',
      text: ['Alex Rivera confirmed it, too. The photos and notes can’t change any more.'],
      action: { label: 'View', url: 'https://rentals.example/leases/l1/condition?at=move-out' },
      mark: 'paid',
    });
    // Managers have no switch for these.
    expect(done).not.toHaveProperty('footer');
  });

  it('tell tenants that a manager wrote down their signature', () => {
    const paper = { names: 'Alex Rivera and Ben Osei', on: new Date('2026-12-18T12:00:00Z') };
    for (const both of [false, true])
      expect(told({ paper, both })).toMatchObject({
        subject: 'Move-in condition of Maple Court 4B',
        heading: 'Move-in condition signed on paper',
        text: [
          'Jordan Mills wrote down that Alex Rivera and Ben Osei signed it on December 18, 2026. If something is missing, you can still add it.',
        ],
        action: { label: 'View', url: 'https://rentals.example/condition?lease=l1&at=move-in' },
        footer: expect.stringContaining('Email notices'),
        mark: 'paid',
      });
  });
});

describe('emails about a deposit', () => {
  const reader = { name: 'Alex Rivera', place: 'Maple Court 4B', from: 'Harbor Homes' };
  const lines = [
    { label: 'Security deposit', value: '$1,850.00' },
    { label: 'Broken window (Living room)', value: '−$180.00' },
  ];
  const told = (over: Partial<Parameters<typeof depositMail>[0]> = {}) =>
    depositMail({
      ...{ ...reader, origin: 'https://rentals.example', path: '/deposit?lease=l1' },
      ...{ back: '$1,670.00', short: null, lines, paid: 'Check 1042, January 4, 2027' },
      ...{ said: null, words: null, ...over },
    });

  it('have the whole statement in them', () => {
    expect(told()).toMatchObject({
      subject: 'Deposit statement for Maple Court 4B',
      heading: 'Your deposit statement',
      name: 'Alex Rivera',
      text: ['Harbor Homes returned $1,670.00 to you.'],
      facts: [
        { label: 'Home', value: 'Maple Court 4B' },
        ...lines,
        { label: 'Returned', value: '$1,670.00' },
        { label: 'Paid', value: 'Check 1042, January 4, 2027' },
      ],
      action: { label: 'View statement', url: 'https://rentals.example/deposit?lease=l1' },
      mark: 'paid',
      from: 'Harbor Homes',
    });
    // Somebody without a login has nowhere to go from here.
    expect(told({ origin: null })).not.toHaveProperty('action');
  });

  it('say what is still owed, and what the law wants them to read', () => {
    const short = told({ back: null, paid: null, short: '$150.00', words: 'You must respond.' });
    expect(short).toMatchObject({
      text: ['Your deposit didn’t cover everything: $150.00 is still owed.', 'You must respond.'],
      mark: 'late',
    });
    expect(short.facts!.at(-1)).toEqual({ label: 'Still owed', value: '$150.00' });
    // What the landlord adds comes before the law, line by line.
    expect(told({ said: 'Thank you.\nJordan', words: 'You must respond.' }).text).toEqual([
      ...['Harbor Homes returned $1,670.00 to you.', 'Thank you.', 'Jordan', 'You must respond.'],
    ]);
    expect(told({ back: null, paid: null })).toMatchObject({
      text: ['Your deposit is settled. Nothing more is owed on either side.'],
      facts: [{ label: 'Home', value: 'Maple Court 4B' }, ...lines],
      mark: 'soon',
    });
  });

  it('remind the landlord while there is time', () => {
    const mail = depositDueMail({
      ...{ ...reader, name: '', from: 'RocketRental', origin: 'https://rentals.example' },
      ...{ tenants: 'Alex Rivera and Mia Chen', held: '$1,850.00', path: '/leases/l1/deposit' },
      due: new Date('2027-01-30T00:00:00Z'),
    });
    expect(mail).toMatchObject({
      subject: 'Deposit due back by January 30: Maple Court 4B',
      heading: 'Return the deposit by January 30',
      facts: [
        { label: 'Home', value: 'Maple Court 4B' },
        { label: 'Tenant', value: 'Alex Rivera and Mia Chen' },
        { label: 'Held', value: '$1,850.00' },
      ],
      action: { label: 'Open statement', url: 'https://rentals.example/leases/l1/deposit' },
      mark: 'soon',
    });
    expect(mail).not.toHaveProperty('footer');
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
    // Somebody they live with pays a part by autopay.
    expect(rentDueMail({ ...mail, more: false, autopay: '$925' }).text).toEqual([
      'Your January rent is due on January 15. Autopay pays $925 of it.',
    ]);
    // Given more time, it is still the rent for its month.
    expect(rentDueMail({ ...mail, by: day('2027-02-05'), more: false })).toMatchObject({
      subject: 'Rent for Maple Court · Unit 2A is due February 5',
      heading: 'Rent is due February 5',
      text: ['Your January rent is due on February 5.'],
      facts: expect.arrayContaining([{ label: 'Due', value: 'February 5, 2027' }]),
    });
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

  it('say what is charged besides the rent of a new lease, where something is', () => {
    const offer = (extras: string) =>
      offerMail({
        ...{ ...reader, ...from, place: lease.place, rent: '$1,895', extras, again: false },
        ...{ starts: day('2027-02-01'), ends: day('2028-01-31') },
      }).facts;
    const facts = [
      { label: 'Home', value: lease.place },
      { label: 'Rent', value: '$1,895 a month' },
      { label: 'Starts', value: 'February 1, 2027' },
      { label: 'Ends', value: 'January 31, 2028' },
    ];
    expect(offer('')).toEqual(facts);
    const charges = 'Parking $50, Move-in special −$100';
    expect(offer(charges)).toEqual([
      ...facts.slice(0, 2),
      { label: 'Monthly charges', value: charges },
      ...facts.slice(2),
    ]);
  });

  it('have the color of what they are about', () => {
    const mail = { ...reader, place: lease.place };
    const rent = { ...mail, due, amount: '$1,850', more: false };
    const repair = { ...mail, requestId: 'leak', title: 'Leaking tap', vendor: null };
    const next = {
      ...{ rent: '$1,895', extras: '', starts: due, ends: day('2028-01-14'), again: false },
    };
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

describe('an offer that was withdrawn', () => {
  it('names the terms that are not to be had any more, and what comes instead', () => {
    const terms = {
      ...{ rent: '$1,465', starts: new Date('2027-03-01'), ends: new Date('2028-02-29') },
      ...{ ...from, name: 'Alex Wu', place: lease.place },
    };
    expect(offerWithdrawnMail({ ...terms, otherwise: 'Your lease ends Feb 28, 2027.' })).toEqual({
      subject: 'Offer withdrawn: new lease for Maple Court · Unit 2A',
      heading: 'Offer withdrawn',
      name: 'Alex Wu',
      text: [
        'Jordan Mills has withdrawn the offer of this new lease. Your lease ends Feb 28, 2027.',
        'Reply to this email if you have any questions.',
      ],
      facts: [
        { label: 'Home', value: lease.place },
        { label: 'Rent', value: '$1,465 a month' },
        { label: 'Starts', value: 'March 1, 2027' },
        { label: 'Ends', value: 'February 29, 2028' },
      ],
      mark: 'ends',
      from: 'Harbor Homes',
    });
  });
});

describe('emails about what somebody wrote', () => {
  const origin = 'https://rentals.example';
  const reader = { name: 'Jordan Mills', origin, from: 'Harbor Homes' };
  const alex = { ...reader, name: 'Alex Wu', by: 'Jordan Mills' };

  it('have the message in them, and lead to the conversation', () => {
    const toLandlord = messageMail({
      ...reader,
      by: 'Alex Wu',
      home: 'Maple Court 2A',
      text: ['The heating is off.'],
      files: '2 photos',
      path: '/inbox?with=alex',
    });
    expect(toLandlord).toMatchObject({
      subject: 'Message from Alex Wu, Maple Court 2A',
      heading: 'Message from Alex Wu',
      facts: [
        { label: 'Home', value: 'Maple Court 2A' },
        { label: 'Files', value: '2 photos' },
      ],
      action: { label: 'Reply', url: `${origin}/inbox?with=alex` },
      footer: expect.stringContaining('Email notices'),
    });
    expect(toLandlord).not.toHaveProperty('note');
    const all = { everyoneAt: 'Maple Court', text: ['No water.'], files: '', path: '/messages' };
    expect(messageMail({ ...alex, ...all })).toMatchObject({
      subject: 'Message from Jordan Mills',
      facts: [{ label: 'To', value: 'Everyone at Maple Court' }],
    });
    // Whoever has no login can only answer by email.
    const byEmail = messageMail({ ...alex, ...all, origin: null });
    expect(byEmail.note).toBe('To answer, reply to this email.');
    expect(byEmail).not.toHaveProperty('action');
    expect(byEmail).not.toHaveProperty('footer');
  });

  it('say what is broken, how bad it is and whether somebody has to be home', () => {
    const repair = {
      ...{ ...reader, by: 'Alex Wu', title: 'The sink leaks', home: 'Maple Court 2A' },
      ...{ text: ['The sink leaks.', 'A lot.'], path: '/maintenance/sink/edit' },
      ...{ category: 'Water', where: 'Kitchen', entry: 'I need to be home — call first' },
    };
    expect(
      newRepairMail({ ...repair, urgent: false, priority: 'Normal', photos: 1 }),
    ).toMatchObject({
      subject: 'New repair: The sink leaks, Maple Court 2A',
      heading: 'New repair',
      facts: [
        { label: 'Home', value: 'Maple Court 2A' },
        { label: 'From', value: 'Alex Wu' },
        { label: 'Room', value: 'Kitchen' },
        { label: 'Type', value: 'Water' },
        { label: 'Priority', value: 'Normal' },
        { label: 'Entry', value: 'I need to be home — call first' },
        { label: 'Photos', value: '1' },
      ],
      action: { label: 'View repair', url: `${origin}/maintenance/sink/edit` },
      mark: 'fix',
    });
    const nothing = { category: null, where: null, entry: null, photos: 0 };
    const urgent = newRepairMail({ ...repair, ...nothing, urgent: true, priority: 'Urgent' });
    expect(urgent).toMatchObject({
      subject: 'Urgent repair: The sink leaks, Maple Court 2A',
      heading: 'Urgent repair',
      mark: 'late',
    });
    expect(urgent.facts!.map(({ label }) => label)).toEqual(['Home', 'From', 'Priority']);
  });

  it('bring a comment to the other side', () => {
    const comment = {
      ...{ ...alex, title: 'The sink leaks', home: 'Maple Court 2A' },
      ...{ text: ['The plumber comes on Friday.'], path: '/repairs#request-sink' },
    };
    expect(repairCommentMail(comment)).toMatchObject({
      subject: 'Comment from Jordan Mills: The sink leaks',
      facts: [
        { label: 'Repair', value: 'The sink leaks' },
        { label: 'Home', value: 'Maple Court 2A' },
      ],
      action: { label: 'Reply', url: `${origin}/repairs#request-sink` },
      mark: 'fix',
    });
    expect(repairCommentMail({ ...comment, origin: null }).note).toContain('reply to this email');
  });
});

describe('emails about autopay', () => {
  const day = (value: string) => new Date(`${value}T00:00:00Z`);
  const reader = {
    name: 'Alex Wu',
    place: lease.place,
    origin: 'https://rentals.example',
    from: 'Harbor Homes',
  };
  const settings = '/pay/autopay?home=2a';
  const due = day('2027-02-01');
  const method = 'Card ••••4242';
  const paid = { ...reader, due, amount: '$1,850', method };

  it('hold what was agreed, and how it changed', () => {
    const agreed = { ...reader, settings, agreement: 'You let Harbor Homes take your rent …' };
    const next = { on: day('2027-01-29'), amount: '$1,850', cardFee: '$53.65' };
    const on = autopayOnMail({ ...agreed, changed: false, next });
    expect(on).toMatchObject({
      subject: 'Autopay is on for Maple Court · Unit 2A',
      heading: 'Autopay is on',
      text: ['You let Harbor Homes take your rent …'],
      facts: [
        { label: 'Home', value: lease.place },
        { label: 'First payment', value: 'January 29, 2027' },
        { label: 'Rent', value: '$1,850' },
        { label: 'Card fee', value: '$53.65' },
      ],
      note: 'If you didn’t do this, reply to this email.',
      action: { label: 'See autopay', url: 'https://rentals.example/pay/autopay?home=2a' },
    });
    // It goes out whatever else is turned off.
    expect(on).not.toHaveProperty('footer');
    const changed = autopayOnMail({ ...agreed, changed: true, next: null });
    expect(changed.heading).toBe('Your autopay has changed');
    expect(changed.facts).toHaveLength(1);
  });

  it('say why it is off, and what is still on its way', () => {
    const theirs = { ...reader, byLandlord: false };
    const off = autopayOffMail({ ...theirs, ended: false, sent: '$1,850' });
    expect(off.text).toEqual([
      'From now on, you pay your rent yourself. A payment of $1,850 is still on its way.',
    ]);
    expect(off.note).toBeTruthy();
    const ended = autopayOffMail({ ...theirs, ended: true });
    expect(ended.text).toEqual(['Your lease has ended, so nothing more is taken.']);
    expect(ended).not.toHaveProperty('note');
    // Nobody has to ask themselves who did that.
    const byLandlord = autopayOffMail({ ...reader, byLandlord: true, ended: false });
    expect(byLandlord.text).toEqual([
      'Harbor Homes turned it off. From now on, you pay your rent yourself.',
    ]);
    expect(byLandlord).not.toHaveProperty('note');
    expect(byLandlord.action).toMatchObject({ label: 'See payments' });
    // Their login can have gone with it. A button would lead nowhere then.
    const apart = autopayOffMail({ ...reader, origin: null, byLandlord: true, ended: false });
    expect(apart.text).toEqual(byLandlord.text);
    expect(apart.note).toBe('To answer, reply to this email.');
    expect(apart).not.toHaveProperty('action');
  });

  it('say what it pays, paid and couldn’t get', () => {
    const soon = { ...paid, on: day('2027-01-29'), settings };
    expect(autopayDueMail(soon)).toMatchObject({
      heading: 'Autopay pays $1,850 on January 29',
      text: ['It is for your February rent. You don’t have to do anything.'],
      action: { label: 'See autopay' },
      mark: 'way',
    });
    expect(autopayDueMail({ ...soon, by: day('2027-02-10') })).toMatchObject({
      text: ['It is for your February rent. You don’t have to do anything.'],
      facts: expect.arrayContaining([{ label: 'Due', value: 'February 10, 2027' }]),
    });
    expect(autopayDueMail({ ...soon, left: '$300' })).toMatchObject({
      text: ['It is for your February rent. $300 is left to pay.'],
      facts: expect.arrayContaining([{ label: 'Left to pay', value: '$300' }]),
      action: { label: 'Pay rent' },
      mark: 'soon',
    });
    expect(autopayPaidMail({ ...paid, arrived: true, cardFee: '$53.65' })).toMatchObject({
      heading: 'Autopay paid $1,850',
      facts: [
        { label: 'Home', value: lease.place },
        { label: 'Card fee', value: '$53.65' },
        { label: 'Paid with', value: method },
      ],
      footer: expect.stringContaining('Email notices'),
      mark: 'paid',
    });
    expect(autopayPaidMail({ ...paid, arrived: false })).toMatchObject({
      heading: 'Autopay sent $1,850',
      text: ['It is for your February rent. From a bank, it takes a few days to arrive.'],
      mark: 'way',
    });
    const reason = 'Not enough money';
    const failed = autopayFailedMail({ ...reader, due, method, left: '$1,850', reason });
    expect(failed).toMatchObject({
      subject: 'Autopay didn’t go through for Maple Court · Unit 2A',
      facts: expect.arrayContaining([
        { label: 'To pay', value: '$1,850' },
        { label: 'Reason', value: reason },
      ]),
      action: { label: 'Pay rent', url: 'https://rentals.example/pay' },
      mark: 'late',
    });
    expect(failed).not.toHaveProperty('footer');
    const silent = autopayFailedMail({ ...reader, due, method, left: '$1,850', reason: null });
    expect(silent.facts?.map(({ label }) => label)).not.toContain('Reason');
  });

  it('ask before they take more', () => {
    expect(
      autopayMoreMail({ ...reader, due, rent: '$1,950', upTo: '$1,850', settings }),
    ).toMatchObject({
      heading: 'Your rent is going up',
      text: [
        'Autopay only pays the $1,850 you agreed to. Confirm the new amount, and it pays all of it.',
      ],
      facts: expect.arrayContaining([{ label: 'New rent', value: '$1,950 a month' }]),
      action: { label: 'Confirm new amount' },
      mark: 'soon',
    });
  });
});
