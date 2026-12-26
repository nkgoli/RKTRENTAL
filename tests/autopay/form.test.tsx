// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { AutopayForm } from '@/app/(tenant)/pay/autopay/AutopayForm';

type Props = ComponentProps<typeof AutopayForm>;
const RENT = 185_000;
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const card = {
  id: 'card',
  type: 'card' as const,
  last4: '1881',
  brand: null,
  funding: 'credit',
};
const bank = { id: 'bank', type: 'ach' as const, last4: '6789', brand: null, funding: null };
/** The next rent, on each day that it can be taken. */
const first = (change = {}): Props['first'] =>
  [0, 1, 3, 5].map((daysBefore) => ({
    daysBefore,
    on: day(`2027-01-${10 - daysBefore}`),
    dueDate: day('2027-01-10'),
    cents: RENT,
    openCents: RENT,
    rentCents: RENT,
    monthlyCents: RENT,
    day: `on January ${10 - daysBefore}`,
    ...change,
  }));
const home: Props['home'] = {
  unitId: 'home-1',
  on: null,
  people: 1,
  rentCents: RENT,
  others: { cents: 0, all: false },
};
const show = (change: Partial<Props['home']> = {}, props: Partial<Props> = {}) =>
  render(
    <AutopayForm
      home={{ ...home, ...change }}
      first={first()}
      methods={[card, bank]}
      unconfirmed={[]}
      offer={{ takes: ['ach', 'card'], bankTakes: '1–2 days' }}
      back="/pay/autopay?home=home-1"
      feeRate={290}
      landlord="Harbor Homes"
      {...props}
    />,
  );
const sent = () => {
  const form = document.querySelector('form')!;
  return Object.fromEntries(new FormData(form));
};
const text = () => document.querySelector('form')!.textContent!;
const pick = (name: string | RegExp) => userEvent.click(screen.getByRole('radio', { name }));
const save = (name = 'Turn on autopay') => screen.getByRole<HTMLButtonElement>('button', { name });
const shown = (name: string) => screen.getByRole<HTMLInputElement>('radio', { name }).checked;

afterEach(cleanup);

describe('the form that turns autopay on', () => {
  it('starts with a way to pay that is saved and the due day, and says what that means', async () => {
    show();
    expect(sent()).toEqual({
      home: 'home-1',
      rent: '185000',
      paymentMethodId: 'card',
      early: '0',
    });
    expect(text()).toContain('First payment$1,903.65 on January 10with the $53.65 card fee');
    expect(text()).toContain(
      'You let Harbor Homes take your rent from your card ••••1881 each month, on the day it is due, up to $1,850 plus a 2.9% card fee, until you turn autopay off.',
    );
    // Nobody to share it with, and nothing to turn off.
    expect(screen.queryByText('How much?')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Turn off' })).toBeNull();
    await pick(/^Bank transfer/);
    await pick('3 days');
    expect(text()).toContain('First payment$1,850 on January 7You let');
    expect(text()).toContain('from your bank account ••••6789 each month, 3 days before it is due');
    expect(sent()).toMatchObject({ paymentMethodId: 'bank', early: '3' });
  });

  it('starts with the way to pay that was just added, and asks for one first', () => {
    const { unmount } = show({}, { added: 'bank' });
    expect(sent()).toMatchObject({ paymentMethodId: 'bank' });
    unmount();
    show({}, { methods: [] });
    expect(document.querySelector('form')).toBeNull();
    const back = encodeURIComponent('/pay/autopay?home=home-1');
    expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      `/pay/methods/new?type=ach&back=${back}`,
      `/pay/methods/new?type=card&back=${back}`,
    ]);
  });

  it('lets people who share a home each pay a part', async () => {
    show({ people: 2 }, { methods: [bank], feeRate: 0 });
    expect(shown('All of it')).toBe(true);
    expect(screen.queryByLabelText('Your part')).toBeNull();
    await pick('A part');
    const amount = screen.getByLabelText<HTMLInputElement>('Your part');
    // Half of it, to begin with.
    expect(amount.value).toBe('925.00');
    expect(text()).toContain('First payment$925 on January 10You let Harbor Homes take $925 of');
    expect(sent()).toMatchObject({ share: 'part', amount: '925.00' });
    await userEvent.clear(amount);
    expect(save().disabled).toBe(true);
    expect(screen.getByRole('alert').textContent).toBe('Enter an amount from $0.01 to $1,850.');
    expect(text()).not.toContain('You let');
    await userEvent.type(amount, '2000');
    expect(save().disabled).toBe(true);
    await pick('All of it');
    expect(save().disabled).toBe(false);
    expect(sent()).not.toHaveProperty('amount');
  });

  it('offers what roommates leave of it', () => {
    const { unmount } = show({ people: 3, others: { cents: 60_000, all: false } });
    // Their parts are taken off first, and all of the rest is one choice.
    expect(shown('The rest')).toBe(true);
    unmount();
    // Somebody already pays all that is left: only a part can be added.
    show({ people: 2, others: { cents: 0, all: true } });
    expect(screen.queryByRole('radio', { name: 'All of it' })).toBeNull();
    expect(sent()).toMatchObject({ share: 'part', amount: '925.00' });
  });

  it('says what is really left to take of the next rent', async () => {
    // Part of the month, and some of it is paid.
    show(
      { people: 2 },
      { first: first({ cents: 50_000, openCents: 50_000, rentCents: 92_500 }), feeRate: 0 },
    );
    expect(text()).toContain('First payment$500 on January 10');
    await pick('A part');
    // Half of a month's rent, of half a month.
    expect(text()).toContain('First payment$462.50 on January 10');
    cleanup();
    // Nothing more is to come by that choice.
    show({}, { first: first().slice(1) });
    expect(text()).not.toContain('First payment');
    expect(text()).toContain('You let Harbor Homes');
  });
});

describe('the form that changes it', () => {
  const on: NonNullable<Props['home']['on']> = {
    daysBefore: 5,
    shareCents: 60_000,
    upToCents: 60_000,
    method: { id: 'card', type: 'card', last4: '1881', funding: 'credit' },
    next: null,
    wantedCents: null,
    failed: [],
    paused: false,
  };

  it('starts with what they have chosen, and can turn it off', () => {
    show({ people: 2, on }, { methods: [bank, card] });
    expect(sent()).toEqual({
      home: 'home-1',
      rent: '185000',
      paymentMethodId: 'card',
      share: 'part',
      amount: '600.00',
      early: '5',
    });
    expect(text()).toContain('Next payment$617.40 on January 5with the $17.40 card fee');
    const off = screen.getByRole<HTMLButtonElement>('button', { name: 'Turn off' });
    expect([off.type, off.name, off.value]).toEqual(['submit', 'stop', 'yes']);
    // Enter saves: that button comes first.
    expect([...document.querySelectorAll('button')].map((button) => button.textContent)).toEqual([
      'Save',
      'Turn off',
    ]);
  });

  it('can be turned off without a way to pay that works, but not saved', () => {
    show({ on: { ...on, paused: true } }, { methods: [] });
    expect(screen.getByRole('link', { name: /^Add a card/ })).toBeTruthy();
    expect(save('Save').disabled).toBe(true);
    expect(save('Turn off').disabled).toBe(false);
    expect(text()).not.toContain('You let');
    expect(sent()).not.toHaveProperty('paymentMethodId');
  });

  it('is sent once, and again after somebody has come back to it', () => {
    show({ on: { ...on, shareCents: null } });
    const form = document.querySelector('form')!;
    const goes = () => fireEvent.submit(form);
    expect(goes()).toBe(true);
    expect(form.getAttribute('aria-busy')).toBe('true');
    expect(goes()).toBe(false);
    fireEvent(window, Object.assign(new Event('pageshow'), { persisted: true }));
    expect(goes()).toBe(true);
  });
});
