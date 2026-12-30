// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  remove: vi.fn(),
  saveLoan: vi.fn(),
  refresh: vi.fn(),
  replace: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mocks.refresh, replace: mocks.replace }),
  usePathname: () => '/properties/elm/returns',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/app/(manager)/returns/actions', () => ({
  saveValueAction: mocks.save,
  removeValueAction: mocks.remove,
  saveMortgageAction: mocks.saveLoan,
  removeMortgageAction: vi.fn(),
}));

import { Values, type PropertyWorth } from '@/components/returns/Values';
import { MemberContext } from '@/components/shell/member';
import { ToastProvider } from '@/components/ui';
import { ReturnsWorkspace } from '@/components/workspace/ReturnsWorkspace';
import type { Member } from '@/lib/auth/areas';
import { computeScopedReturns } from '@/lib/metrics/scoped';
import { mortgageViews } from '@/lib/mortgages/view';
import type { Purchase } from '@/lib/returns/core';
import { resolvePeriod } from '@/lib/returns/period';
import { standingAfter, standingTogether } from '@/lib/worth/core';
import type { ValueRow } from '@/lib/worth/service';
import { pressButton } from '../press';

const now = new Date('2026-12-24T18:00:00Z');
const d = (day: string) => new Date(`${day}T00:00:00.000Z`);

const appraised: ValueRow = {
  ...{ id: 'v2', propertyId: 'elm' },
  ...{ on: '2026-12-01', cents: 45_000_000, source: 'Appraisal' },
};
const guessed: ValueRow = {
  ...{ id: 'v1', propertyId: 'elm' },
  ...{ on: '2025-01-03', cents: 41_500_000, source: null },
};
/** $100,000 without interest, $1,000 a month since March. */
const loan = {
  ...{ id: 'm1', propertyId: 'elm', lender: 'Lone Oak Bank', monthlyCents: 100_000 },
  ...{ firstPaymentOn: d('2026-03-01'), lastPaymentOn: null },
  ...{ amountCents: 10_000_000, rate: 0 },
};
const vague = { ...loan, amountCents: null, rate: null };

const property = (
  over: { values?: ValueRow[]; purchase?: Purchase; loans?: Shown['loans'] } = {},
  end = '2027-01-01',
  [id, name] = ['elm', '18 Elm Street'],
): PropertyWorth => {
  const { values = [guessed, appraised], loans = [loan] } = over;
  const purchase = over.purchase ?? { purchasePriceCents: 38_000_000, boughtOn: '2022-03-14' };
  const standing = standingAfter({ values, purchase }, loans, { end: d(end) }, now);
  return { id, name, worth: { values, purchase, standing } };
};

type Shown = {
  loans?: (typeof loan | typeof vague)[];
  until?: string;
  adding?: boolean;
  who?: Member;
};
const show = (
  properties = [property()],
  { loans = [loan], who = { role: 'MANAGER' }, ...over }: Shown = {},
) =>
  render(
    <MemberContext.Provider value={who}>
      <ToastProvider>
        <Values
          properties={properties}
          loans={mortgageViews(loans, properties, now)}
          total={
            properties.length > 1
              ? standingTogether(properties.map(({ worth }) => worth.standing))
              : undefined
          }
          {...over}
        />
      </ToastProvider>
    </MemberContext.Provider>,
  );

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ now, toFake: ['Date'] });
  mocks.save.mockResolvedValue({ saved: true });
  mocks.remove.mockResolvedValue(undefined);
  mocks.saveLoan.mockResolvedValue({ saved: true });
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
  window.history.replaceState(null, '', '/returns?period=12M');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const dialog = (name: RegExp | string = /value$/) => screen.getByRole('dialog', { name });
const field = (name: RegExp | string) => within(dialog()).getByLabelText(name) as HTMLInputElement;
const press = (name: string) => pressButton(name, dialog());
const sent = () => [
  mocks.save.mock.lastCall![0],
  Object.fromEntries(mocks.save.mock.lastCall![1] as FormData),
];
/** Value, loans and equity. */
const sums = () => [...document.querySelectorAll('dl dd')].map(({ textContent }) => textContent);
const listed = () => screen.queryAllByRole('listitem').map((row) => row.textContent);
const rows = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map((row) => [...(row as HTMLTableRowElement).cells].map(({ textContent }) => textContent));

describe('what one property is worth', () => {
  it('is the last value, with what is owed on it and every one before', () => {
    show();
    expect(screen.getByRole('heading', { name: 'Value' })).toBeTruthy();
    // Ten payments since March.
    expect(sums()).toEqual(['$450,000', '$90,000', '$360,000']);
    expect(listed()).toEqual([
      'Dec 1, 2026Appraisal$450,000Edit',
      'Jan 3, 2025$415,000Edit',
      'Purchase priceMar 14, 2022 · +$70,000 since$380,000Edit',
    ]);
    // The price is changed with the property itself.
    const price = screen.getByRole('link', { name: 'Edit purchase price' });
    expect(price.getAttribute('href')).toBe('/properties/elm/edit');
  });

  it('is that of the last day of a period that is over', () => {
    show([property({}, '2026-01-01')], { until: '2025-12-31' });
    expect(screen.getByText('Dec 31, 2025')).toBeTruthy();
    // The loan began after it, and nobody had valued it again.
    expect(sums()).toEqual(['$415,000', '—', '$415,000']);
    expect(listed()[2]).toBe('Purchase priceMar 14, 2022$380,000Edit');
  });

  it('can be less than what is owed, or what was paid', () => {
    const low = { ...appraised, cents: 8_000_000 };
    show([property({ values: [low] })]);
    expect(sums()).toEqual(['$80,000', '$90,000', '−$10,000']);
    expect(listed()[1]).toBe('Purchase priceMar 14, 2022 · −$300,000 since$380,000Edit');
  });

  it('can be unknown', () => {
    const nothing = property({ values: [], purchase: {}, loans: [] });
    show([nothing], { loans: [] });
    expect(sums()).toEqual([]);
    expect(listed()).toEqual(['Purchase priceAdd']);
    const price = screen.getByRole('link', { name: 'Add purchase price' });
    expect(price.getAttribute('href')).toBe('/properties/elm/edit');
    cleanup();
    // Only the price, and nobody said when.
    show([property({ values: [], purchase: { purchasePriceCents: 38_000_000 }, loans: [] })], {
      loans: [],
    });
    expect(sums()).toEqual(['$380,000', '—', '$380,000']);
    expect(listed()).toEqual(['Purchase price$380,000Edit']);
  });

  it('has a price that only managers change', () => {
    const helper: Member = { role: 'HELPER', areas: ['MONEY'] };
    show([property()], { who: helper });
    expect(listed()).toEqual([
      'Dec 1, 2026Appraisal$450,000Edit',
      'Jan 3, 2025$415,000Edit',
      'Purchase priceMar 14, 2022 · +$70,000 since$380,000',
    ]);
    expect(screen.queryByRole('link')).toBeNull();
    cleanup();
    show([property({ values: [], purchase: {}, loans: [] })], { loans: [], who: helper });
    expect(screen.getByText('None entered.')).toBeTruthy();
    expect(listed()).toEqual([]);
  });

  it('leads to the loan of which too little is known', async () => {
    show([property({ loans: [vague] })], { loans: [vague] });
    expect(sums()).toEqual(['$450,000', 'Add loan amount', '—']);
    await userEvent.click(button('Add loan amount'));
    const form = within(dialog('Edit mortgage'));
    await userEvent.type(form.getByLabelText(/^Loan amount/), '250,000');
    await pressButton('Save', dialog('Edit mortgage'));
    await waitFor(() => expect(mocks.saveLoan).toHaveBeenCalledOnce());
    expect(mocks.saveLoan.mock.lastCall![0]).toBe('m1');
    cleanup();

    // Of two it is the one without an amount.
    const second = { ...vague, id: 'm2', lender: 'Bluebonnet Credit Union' };
    show([property({ loans: [loan, second] })], { loans: [loan, second] });
    await userEvent.click(button('Add loan amount'));
    const lender = within(dialog('Edit mortgage')).getByLabelText(/^Lender/) as HTMLInputElement;
    expect(lender.value).toBe('Bluebonnet Credit Union');
  });

  it('shows the last five at first', async () => {
    const many = Array.from({ length: 7 }, (_, index) => ({
      ...guessed,
      id: `v${index}`,
      on: `202${index}-01-01`,
    }));
    show([property({ values: many })]);
    expect(listed()).toHaveLength(5);
    expect(listed()[0]).toContain('Jan 1, 2026');
    await userEvent.click(button('Show all 8'));
    expect(listed()).toHaveLength(8);
  });
});

describe('what several properties are worth', () => {
  const shop = property(
    { values: [], purchase: { purchasePriceCents: 90_000_000 }, loans: [] },
    '2027-01-01',
    ['shop', 'Corner Shop'],
  );
  const lot = property({ values: [], purchase: {}, loans: [] }, '2027-01-01', ['lot', 'Back Lot']);

  it('stands in a table with its sum', () => {
    show([property(), shop, lot]);
    expect(screen.getByRole('heading', { name: 'Property values' })).toBeTruthy();
    expect(rows()).toEqual([
      ['18 Elm StreetDec 1, 2026 · Appraisal', '$450,000', '$90,000', '$360,000', 'Edit'],
      ['Corner ShopPurchase price', '$900,000', '—', '$900,000', 'Add'],
      ['Back Lot', '—', '—', '—', 'Add'],
      ['Portfolio2 of 3 properties', '$1,350,000', '$90,000', '$1,260,000', ''],
    ]);
    cleanup();
    show([property(), shop]);
    expect(rows()[2][0]).toBe('Portfolio');
  });

  it('has no equity while one of the loans is unknown', async () => {
    show([property({ loans: [vague] }), shop], { loans: [vague] });
    expect(rows()[0].slice(2, 4)).toEqual(['Add loan amount', '—']);
    expect(rows()[2]).toEqual(['Portfolio', '$1,350,000', '—', '—', '']);
    await userEvent.click(button('Add loan amount'));
    expect(within(dialog('Edit mortgage')).getByText('18 Elm Street')).toBeTruthy();
  });

  it('asks for the loan of its own row', async () => {
    const theirs = { ...vague, id: 'm2', propertyId: 'shop', lender: 'Bluebonnet Credit Union' };
    const both = [
      property({ loans: [vague] }),
      property({ loans: [theirs] }, '2027-01-01', ['shop', 'Corner Shop']),
    ];
    show(both, { loans: [vague, theirs] });
    const [, second] = screen.getAllByRole('button', { name: 'Add loan amount' });
    await userEvent.click(second);
    const form = within(dialog('Edit mortgage'));
    expect(form.getByText('Corner Shop')).toBeTruthy();
    const lender = form.getByLabelText(/^Lender/) as HTMLInputElement;
    expect(lender.value).toBe('Bluebonnet Credit Union');
  });

  it('is that of the last day of a period that is over', async () => {
    const until = '2025-12-31';
    show([property({}, '2026-01-01'), shop], { until });
    expect(screen.getByText('Dec 31, 2025')).toBeTruthy();
    expect(rows()[0]).toEqual([
      ...['18 Elm StreetJan 3, 2025', '$415,000', '—', '$415,000', 'Edit'],
    ]);
    // It is that one which is put right there.
    await userEvent.click(button('Edit value of 18 Elm Street'));
    expect(field('Date').value).toBe('2025-01-03');
  });

  it('is put right from its row, or entered for it', async () => {
    show([property(), shop]);
    await userEvent.click(button('Edit value of 18 Elm Street'));
    expect(field('Amount').value).toBe('450,000.00');
    expect(field('Date').value).toBe('2026-12-01');
    expect(field(/^Source/).value).toBe('Appraisal');
    expect(within(dialog()).getByText('18 Elm Street')).toBeTruthy();
    await press('Cancel');

    await userEvent.click(button('Add value of Corner Shop'));
    expect(within(dialog()).queryByLabelText('Property')).toBeNull();
    // Most likely it is what it is worth today.
    expect(field('Date').value).toBe('2026-12-24');
    await userEvent.type(field('Amount'), '950,000');
    await press('Add value');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent()).toEqual([
      null,
      { propertyId: 'shop', amount: '950,000', valuedOn: '2026-12-24', source: '' },
    ]);
    expect(screen.getByText('Value added')).toBeTruthy();
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it('asks for the property of a new one', async () => {
    show([property(), shop]);
    await userEvent.click(button('Add value'));
    const names = within(field('Property')).getAllByRole('option');
    expect(names.map(({ textContent }) => textContent)).toEqual([
      'Choose a property',
      '18 Elm Street',
      'Corner Shop',
    ]);
  });
});

describe('a value', () => {
  it('says what is wrong next to the field and keeps the entries', async () => {
    mocks.save.mockResolvedValue({ problems: { valuedOn: 'This day has a value already.' } });
    show();
    await userEvent.click(button('Add value'));
    await userEvent.type(field('Amount'), '1');
    await press('Add value');
    expect(await within(dialog()).findByText('This day has a value already.')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(field('Date')));
    expect(field('Amount').value).toBe('1');
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it('offers where it can come from', async () => {
    show();
    await userEvent.click(button('Add value'));
    const list = document.getElementById(field(/^Source/).getAttribute('list')!)!;
    expect([...list.querySelectorAll('option')].map(({ value }) => value)).toContain('Appraisal');
    expect(field('Date').max).toBe('2026-12-24');
  });

  it('is put right, or removed after a yes', async () => {
    show();
    await userEvent.click(button('Edit value of Jan 3, 2025'));
    await userEvent.clear(field('Amount'));
    await userEvent.type(field('Amount'), '420,000');
    await press('Save');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent()).toEqual([
      'v1',
      { propertyId: 'elm', amount: '420,000', valuedOn: '2025-01-03', source: '' },
    ]);
    expect(screen.getByText('Value saved')).toBeTruthy();

    await userEvent.click(button('Edit value of Dec 1, 2026'));
    await press('Remove');
    const confirm = dialog('Remove this value?');
    expect(confirm.textContent).toContain('$450,000.00 · Dec 1, 2026');
    await userEvent.click(within(confirm).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(mocks.remove).toHaveBeenCalledExactlyOnceWith('v2'));
    expect(await screen.findByText('Value removed')).toBeTruthy();
  });

  it('opens by link, once', async () => {
    window.history.replaceState(null, '', '/returns?property=elm&value=new#values');
    show([property()], { adding: true });
    await press('Cancel');
    const { pathname, search, hash } = window.location;
    expect(pathname + search + hash).toBe('/returns?property=elm#values');
  });

  it('opens by link on the page of its property too', () => {
    const { id, name, worth } = property();
    const returns = computeScopedReturns({
      property: { purchasePriceCents: 38_000_000, loans: undefined, first: undefined },
      ...{ units: [], payments: [], expenses: [], period: resolvePeriod('12M', now) },
    });
    const entries = {
      ...{ kind: 'cost' as const, entries: [], repeating: [], total: 0, page: 1, size: 10 },
      ...{ long: false, category: null, search: '', asked: {}, from: '2026-01-01', before: null },
    };
    const open = (addingValue: boolean) =>
      render(
        <ToastProvider>
          <ReturnsWorkspace
            {...{ returns, worth, entries, addingValue, now, propertyId: id, propertyName: name }}
            mortgages={[]}
            properties={[{ id, name, homes: [] }]}
          />
        </ToastProvider>,
      );
    open(false);
    expect(screen.queryByRole('dialog')).toBeNull();
    cleanup();
    open(true);
    expect(within(dialog('Add value')).getByText('18 Elm Street')).toBeTruthy();
  });
});
