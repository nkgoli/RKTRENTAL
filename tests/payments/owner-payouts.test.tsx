// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SentPayout } from '@/lib/ledger/payouts';

const mocks = vi.hoisted(() => ({
  save: vi.fn<(id: string | null, data: FormData) => Promise<unknown>>(),
  remove: vi.fn<(id: string) => Promise<void>>(),
  run: vi.fn<(data: FormData) => Promise<void>>(),
  refresh: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/app/(manager)/payments/actions', () => ({
  savePayoutAction: mocks.save,
  removePayoutAction: mocks.remove,
  runPayoutsAction: mocks.run,
}));

import { OwnerPayouts, type OwnerPayout } from '@/app/(manager)/payments/OwnerPayouts';
import { ToastProvider } from '@/components/ui';
import { browserParts } from '../lease-editor/fixture';
import { pressButton } from '../press';

/** What an element says, with a space between its parts. */
const line = (element: Element) => {
  const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const words: string[] = [];
  while (texts.nextNode()) words.push(texts.currentNode.textContent!);
  return words.join(' ').replace(/\s+/g, ' ').trim();
};

const of = (propertyId: string, propertyName: string, change: Partial<OwnerPayout> = {}) => {
  const row = {
    ...{ propertyId, propertyName, ownerName: 'Harbor Holdings' as string | null },
    ...{ collectedCents: 185_000, paidOutCents: 0, keptCents: 0, ...change },
  };
  const readyCents = Math.max(0, row.collectedCents - row.paidOutCents - row.keptCents);
  return { readyCents, ...row };
};
const maple = (change: Partial<OwnerPayout> = {}) => of('maple', 'Maple Court', change);
const oak = (change: Partial<OwnerPayout> = {}) => of('oak', 'Oak Row', change);
const check: SentPayout = {
  ...{ id: 'p1', propertyId: 'maple', propertyName: 'Maple Court', month: '2026-12' },
  ...{ amountCents: 170_000, keptCents: 15_000, sentOn: '2026-12-10' },
  ...{ paidWith: 'CHECK', checkNumber: '1042', note: 'Less my fee' },
  ...{ status: 'paid', byHand: true, recordedAt: '2026-12-11T09:00:00.000Z' },
};
const paid = { paidOutCents: 170_000, keptCents: 15_000 };
type Shown = Partial<Parameters<typeof OwnerPayouts>[0]>;
const card = ({ ...change }: Shown = {}) => (
  <ToastProvider>
    <OwnerPayouts
      month="2026-12"
      day="2026-12-22"
      payouts={[maple(), oak()]}
      unsent={[]}
      sent={[]}
      sends={false}
      scope={{}}
      filter="all"
      {...change}
    />
  </ToastProvider>
);
const show = (change?: Shown) => render(card(change));

const dialog = () => screen.getByRole('dialog', { name: /payout$/ });
const KEPT = /^Kept for fees and costs/;
const box = (name: string | RegExp) =>
  within(dialog()).getByRole<HTMLInputElement>('textbox', { name });
const pick = (name: string) => within(dialog()).getByRole<HTMLSelectElement>('combobox', { name });
const day = () => within(dialog()).getByLabelText<HTMLInputElement>('Sent');
const way = (name: string) => within(dialog()).getByRole('radio', { name });
const type = (name: string | RegExp, value: string) =>
  fireEvent.change(box(name), { target: { value } });
const press = (name: string) => pressButton(name, dialog());
const sent = () => {
  const [id, data] = mocks.save.mock.lastCall!;
  return [id, Object.fromEntries(data)];
};
const hint = () => within(dialog()).queryByText(/ to send$|than came in$/)?.textContent ?? null;
const rows = (name: string) =>
  within(screen.getByRole('list', { name })).getAllByRole('listitem').map(line);
const open = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const said = (text: string | RegExp) => screen.findByText(text);

beforeEach(() => {
  vi.resetAllMocks();
  browserParts();
  mocks.save.mockResolvedValue({ saved: true });
  mocks.remove.mockResolvedValue();
  // Late in the evening here: in UTC it is the next day.
  vi.stubEnv('TZ', 'America/Chicago');
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T23:30:00-06:00') });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('the owner payouts of a month', () => {
  it('say what is ready, sent and kept, and for whom', () => {
    show({ payouts: [maple(paid), oak(), of('elm', 'Elm House', { collectedCents: 0 })] });
    const region = screen.getByRole('region', { name: 'Owner payouts' });
    expect(line(region.querySelector('p')!)).toBe(
      '$1,850 ready · $1,700 sent · $150 kept · Harbor Holdings',
    );
    expect(rows('Ready by property')).toEqual([
      'Maple Court $1,850 collected · $1,700 sent · $150 kept $0',
      'Oak Row $1,850 Record',
    ]);
    // Half of what came in is settled.
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('50');
    expect(screen.getByText('1 property with nothing to send')).toBeTruthy();
    expect(screen.queryByText('Sent')).toBeNull();
  });

  it('name each owner where there are several', () => {
    show({ payouts: [maple(), oak({ ownerName: null })] });
    expect(rows('Ready by property')).toEqual([
      'Maple Court Harbor Holdings $1,850 Record',
      'Oak Row No owner assigned $1,850 Record',
    ]);
    open('Record payout');
    expect([...pick('Property').options].map(({ text }) => text)).toEqual([
      'Choose a property',
      'Maple Court · Harbor Holdings',
      'Oak Row',
    ]);
  });

  it('list what was sent with its day and its way', () => {
    show({
      payouts: [maple(paid), oak()],
      sent: [
        check,
        { ...check, id: 'p2', sentOn: null, paidWith: null, checkNumber: null, keptCents: 0 },
        {
          ...{ ...check, id: 'p3', byHand: false, paidWith: null, checkNumber: null, note: null },
          ...{ keptCents: 0, status: 'pending', sentOn: null },
        },
        { ...check, id: 'p4', byHand: false, status: 'failed', note: null, keptCents: 0 },
      ],
    });
    expect(rows('Sent')).toEqual([
      'Maple Court Dec 10 · Check 1042 · $150 kept · Less my fee $1,700 Edit',
      // It was only marked as sent, on the day it is for them.
      'Maple Court Dec 11 · Less my fee $1,700 Edit',
      'Maple Court Dec 11 · On its way $1,700',
      'Maple Court Dec 10 · Check 1042 Failed $1,700',
    ]);
  });

  it('are marked as sent in one go, as before', () => {
    show({ unsent: [{ month: '2026-11', readyCents: 5_000 }], scope: { propertyId: 'maple' } });
    expect(rows('Other months')).toEqual(['November 2026 $50 to send']);
    expect(screen.getByRole('link', { name: 'November 2026' }).getAttribute('href')).toBe(
      '/payments?month=2026-11&propertyId=maple',
    );
    open('Mark as sent');
    const asked = screen.getByRole('dialog', { name: 'Mark owner payouts as sent?' });
    expect(line(asked)).toContain('Records $3,700 in owner payouts for December 2026.');
    cleanup();
    show({ payouts: [maple(paid)] });
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Mark as sent' }).disabled).toBe(
      true,
    );
    cleanup();
    show({ sends: true });
    expect(screen.getByRole('button', { name: 'Send payouts' })).toBeTruthy();
  });

  it('show the day of the server until the page knows theirs', () => {
    const marked = { ...check, sentOn: null, recordedAt: '2026-12-11T05:00:00.000Z' };
    const says = renderToString(card({ sent: [marked] }));
    expect([says.includes('Dec 11'), says.includes('Dec 10')]).toEqual([true, false]);
    show({ sent: [marked] });
    expect(rows('Sent')).toEqual([expect.stringContaining('Dec 10')]);
  });
});

describe('recording a payout', () => {
  it('starts with all that is ready, less what is kept', async () => {
    show();
    open('Record payout for Maple Court');
    expect(pick('Property').value).toBe('maple');
    expect(pick('Month').value).toBe('2026-12');
    expect(pick('Month').options).toHaveLength(13);
    expect([pick('Month').options[0].text, pick('Month').options[12].text]).toEqual([
      'December 2026',
      'December 2025',
    ]);
    // The day it is here.
    expect([day().value, day().max]).toEqual(['2026-12-22', '2026-12-22']);
    expect([box('Amount').value, hint()]).toEqual(['1,850.00', null]);
    type(KEPT, '150');
    expect([box('Amount').value, hint()]).toEqual(['1,700.00', null]);
    fireEvent.click(way('Check'));
    type('Check number', '1042');
    type('Note', 'Less my fee');
    await press('Record payout');
    await said('Payout recorded');
    expect(sent()).toEqual([
      null,
      {
        ...{ key: expect.stringMatching(/^[0-9a-f]{24}$/), propertyId: 'maple' },
        ...{ month: '2026-12', date: '2026-12-22', amount: '1,700.00', kept: '150' },
        ...{ paidWith: 'CHECK', checkNumber: '1042', note: 'Less my fee' },
      },
    ]);
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps an amount that was typed, and says what it leaves', () => {
    show();
    open('Record payout for Maple Court');
    type('Amount', '1,000');
    expect(hint()).toBe('Leaves $850.00 to send');
    type(KEPT, '50');
    expect([box('Amount').value, hint()]).toEqual(['1,000', 'Leaves $800.00 to send']);
    type('Amount', '2,000');
    expect(hint()).toBe('$200.00 more than came in');
    // What isn't an amount yet isn't counted.
    type('Amount', 'some');
    expect(hint()).toBeNull();
  });

  it('knows the amount only of the month that is shown', async () => {
    show();
    open('Record payout');
    expect([pick('Property').value, box('Amount').value]).toEqual(['', '']);
    fireEvent.change(pick('Property'), { target: { value: 'oak' } });
    expect(box('Amount').value).toBe('1,850.00');
    fireEvent.change(pick('Month'), { target: { value: '2026-11' } });
    expect([box('Amount').value, hint()]).toEqual(['', null]);
    type('Amount', '900');
    expect(hint()).toBeNull();
    fireEvent.click(way('Zelle'));
    await press('Record payout');
    // It isn't on this page, so there is a way to it.
    await said('Payout recorded');
    expect(screen.getByRole('link', { name: 'November 2026' }).getAttribute('href')).toBe(
      '/payments?month=2026-11',
    );
    expect(sent()[1]).toMatchObject({ propertyId: 'oak', month: '2026-11', amount: '900' });
  });

  it('is never for a month that is still to come', () => {
    show({ month: '2027-01', payouts: [maple({ collectedCents: 0 }), oak({ collectedCents: 0 })] });
    open('Record payout');
    expect([pick('Month').value, pick('Month').options[0].text]).toEqual([
      '2026-12',
      'December 2026',
    ]);
    cleanup();
    // One of long ago is there while it is shown.
    show({ month: '2024-03' });
    open('Record payout');
    expect([pick('Month').value, [...pick('Month').options].at(-1)!.text]).toEqual([
      '2024-03',
      'March 2024',
    ]);
  });

  it('is for the only property there is', () => {
    show({ payouts: [maple()] });
    // One button is enough for it.
    expect(rows('Ready by property')).toEqual(['Maple Court $1,850']);
    open('Record payout');
    expect(within(dialog()).queryByRole('combobox', { name: 'Property' })).toBeNull();
    expect(box('Amount').value).toBe('1,850.00');
    cleanup();
    // Also where a part of it went out, with something to edit below.
    show({ payouts: [maple({ paidOutCents: 100_000 })], sent: [check] });
    expect(rows('Ready by property')).toEqual(['Maple Court $1,850 collected · $1,000 sent $850']);
    cleanup();
    show({ payouts: [] });
    expect(screen.queryByRole('button', { name: 'Record payout' })).toBeNull();
  });

  it('says beside each field what is wrong with it', async () => {
    mocks.save.mockResolvedValue({
      problems: { propertyId: 'Choose a property.', paidWith: 'Choose how it was paid.' },
    });
    show();
    open('Record payout');
    type('Amount', '900');
    await press('Record payout');
    await said('Choose a property.');
    expect(document.activeElement).toBe(pick('Property'));
    fireEvent.click(way('Cash'));
    expect(screen.queryByText('Choose how it was paid.')).toBeNull();
    mocks.save.mockResolvedValue({ problems: {}, message: 'This property was removed.' });
    await press('Record payout');
    await said('This property was removed.');
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});

describe('a payout that was recorded', () => {
  const before = { payouts: [maple(paid), oak()], sent: [check] };

  it('opens with all that was entered, and is put right', async () => {
    show(before);
    open('Edit payout for Maple Court, Dec 10');
    expect([pick('Property').value, pick('Month').value, day().value]).toEqual([
      'maple',
      '2026-12',
      '2026-12-10',
    ]);
    expect([box('Amount').value, box(KEPT).value, hint()]).toEqual(['1,700.00', '150.00', null]);
    expect(
      way('Check').getAttribute('aria-checked') ??
        String((way('Check') as HTMLInputElement).checked),
    ).toBe('true');
    expect([box('Check number').value, box('Note').value]).toEqual(['1042', 'Less my fee']);
    // What it took is there to be given out again, only of its own property.
    type('Amount', '1,600');
    expect(hint()).toBe('Leaves $100.00 to send');
    fireEvent.change(pick('Property'), { target: { value: 'oak' } });
    expect(hint()).toBe('Leaves $100.00 to send');
    type('Amount', '1,900');
    expect(hint()).toBe('$200.00 more than came in');
    await press('Save');
    await said('Payout saved');
    expect(sent()).toMatchObject(['p1', { propertyId: 'oak', amount: '1,900', kept: '150.00' }]);
  });

  it('that was only marked as sent opens with the day of that', () => {
    // In the evening of the 10th here, which is the 11th in UTC.
    const recordedAt = '2026-12-11T04:00:00.000Z';
    show({ ...before, sent: [{ ...check, sentOn: null, paidWith: null, recordedAt }] });
    open('Edit payout for Maple Court, Dec 10');
    expect(day().value).toBe('2026-12-10');
    expect(within(dialog()).queryByRole('radio', { checked: true })).toBeNull();
  });

  it('can be of a property that is archived, or of long ago', () => {
    const old = { ...check, propertyId: 'elm', propertyName: 'Elm House', month: '2024-03' };
    show({ payouts: [maple(), oak()], sent: [old], month: '2024-03' });
    open(/^Edit payout for Elm House/);
    expect([pick('Property').value, pick('Month').value]).toEqual(['elm', '2024-03']);
    expect([...pick('Property').options].at(-1)!.text).toBe('Elm House');
    // Nobody knows here what came in for it.
    expect(hint()).toBeNull();
  });

  it('is taken off only after it was asked', async () => {
    show(before);
    open('Edit payout for Maple Court, Dec 10');
    await press('Remove');
    const asked = await screen.findByRole('dialog', { name: 'Remove this payout?' });
    expect(line(asked)).toContain('It shows as ready to send again.');
    expect(mocks.remove).not.toHaveBeenCalled();
    await pressButton('Remove', asked);
    await waitFor(() => expect(mocks.remove).toHaveBeenCalledExactlyOnceWith('p1'));
    await said('Payout removed');
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });
});
