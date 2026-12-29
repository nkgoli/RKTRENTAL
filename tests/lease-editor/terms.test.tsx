// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect, useState, type ReactNode } from 'react';

vi.mock('@/app/(manager)/leases/new/actions', () => ({
  saveLeaseDraftAction: vi.fn(),
  startLeaseAction: vi.fn(),
}));
vi.mock('@/app/(manager)/leases/actions', () => ({ deleteDraftLeaseAction: vi.fn() }));
vi.mock('@/app/(manager)/owners/actions', () => ({ chooseOwnerAction: vi.fn() }));
vi.mock('@/components/upload', () => ({ FileUploader: () => <div>Upload files</div> }));

import { Dates } from '@/components/lease-editor/Dates';
import { LeaseEditor } from '@/components/lease-editor/LeaseEditor';
import { Home, Living, Utilities } from '@/components/lease-editor/Living';
import { MoreFees, Rent } from '@/components/lease-editor/Rent';
import type { PartProps } from '@/components/lease-editor/controls';
import type { Change } from '@/components/lease-editor/useWording';
import { ToastProvider } from '@/components/ui';
import { agreementOf } from '@/lib/lease-create/agreement';
import { settle } from '@/lib/lease-create/draft-model';
import type { TemplateItem } from '@/lib/lease-create/templates';
import type { WizardDraft } from '@/lib/lease-create/types';
import { smallLease } from '../lease-create/small-lease';
import { browserParts, editorProps, leaseDraft, withTenant } from './fixture';

const draft = leaseDraft({ startDate: '2035-01-15' });
let latest = draft;

/** A part of the panel with a working lease behind it. */
function Live({
  part,
  start = draft,
}: {
  part: (props: PartProps & { change: Change }) => ReactNode;
  start?: WizardDraft;
}) {
  const [value, setValue] = useState(start);
  useEffect(() => {
    latest = value;
  });
  const change: Change = (recipe) => setValue(recipe);
  return part({
    draft: value,
    errors: {},
    update: (patch) => setValue((current) => settle({ ...current, ...patch })),
    change,
  });
}
const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const type = (label: string, value: string) =>
  fireEvent.change(field(label), { target: { value } });
const toggle = (name: string | RegExp) => screen.getByRole('switch', { name });
const isOn = (name: string | RegExp) => toggle(name).getAttribute('aria-checked') === 'true';
const chip = (name: string) => screen.getByRole('button', { name });
/** Dates keep together on the paper. */
const plain = (text?: string | null) => (text ?? '').replaceAll('\u00a0', ' ');
const errorOf = (label: string) =>
  document.getElementById(field(label).getAttribute('aria-describedby')!)?.textContent;

beforeEach(browserParts);
afterEach(cleanup);

describe('dates', () => {
  it('ends after a year until another day is chosen, and leads back to the year', () => {
    render(<Live part={(props) => <Dates {...props} />} />);
    expect(field('Starts').value).toBe('2035-01-15');
    expect(field('Ends').value).toBe('2036-01-14');
    type('Starts', '2035-02-01');
    expect(field('Ends').value).toBe('2036-01-31');
    expect(screen.queryByRole('button', { name: '1 year' })).toBeNull();
    type('Ends', '2035-07-31');
    expect(latest).toMatchObject({ endOption: 'custom', endDate: '2035-07-31' });
    // A day somebody chose stays when the start moves.
    type('Starts', '2035-03-01');
    expect(field('Ends').value).toBe('2035-07-31');
    fireEvent.click(chip('1 year'));
    expect(field('Ends').value).toBe('2036-02-29');
  });

  it('has no end, and nothing after it, from month to month', () => {
    render(<Live part={(props) => <Dates {...props} />} />);
    fireEvent.click(toggle('Month to month'));
    expect(screen.queryByLabelText('Ends')).toBeNull();
    expect(screen.queryByRole('switch', { name: 'Continues after the end date' })).toBeNull();
    expect(latest.leaseType).toBe('month-to-month');
    fireEvent.click(toggle('Month to month'));
    expect(field('Ends').value).toBe('2036-01-14');
  });

  it('asks for the notice only when the lease goes on after its end date', () => {
    render(<Live part={(props) => <Dates {...props} />} />);
    expect(screen.queryByLabelText('Notice to end it')).toBeNull();
    fireEvent.click(toggle('Continues after the end date'));
    expect(field('Notice to end it').value).toBe('60');
    type('Notice to end it', '90');
    expect(latest.renewalNoticeDays).toBe(90);
  });

  it('says until when the lease that is renewed runs', () => {
    const { rerender } = render(
      <Live part={(props) => <Dates {...props} sourceEnd="2035-01-14" />} />,
    );
    expect(screen.getByText('The current lease ends January 14, 2035')).toBeTruthy();
    rerender(<Live part={(props) => <Dates {...props} sourceEnd="2035-01-14" sourceMonthly />} />);
    expect(screen.getByText('The current lease is month to month')).toBeTruthy();
  });

  it('links an error to its control', () => {
    const errors = { endDate: 'End date must be on or after start date.' };
    const custom = settle({ ...draft, endOption: 'custom', customEndDate: '2034-12-01' });
    render(<Dates draft={custom} update={vi.fn()} errors={errors} />);
    expect(field('Ends').getAttribute('aria-invalid')).toBe('true');
    expect(errorOf('Ends')).toBe(errors.endDate);
  });
});

describe('rent', () => {
  const show = (value = draft, errors = {}) => {
    const update = vi.fn();
    render(
      <>
        <Rent draft={value} update={update} errors={errors} />
        <MoreFees draft={value} update={update} errors={errors} />
      </>,
    );
    return update;
  };

  it('reads like the lease until it is typed in', () => {
    render(<Live part={(props) => <Rent {...props} />} />);
    const rent = field('Each month');
    expect(rent.value).toBe('$1,600');
    fireEvent.focus(rent);
    expect(rent.value).toBe('1600');
    type('Each month', '1650.5');
    fireEvent.blur(rent);
    expect(rent.value).toBe('$1,650.50');
    expect(field('Late after').value).toBe('5 days');
    fireEvent.focus(field('Late after'));
    type('Late after', '1');
    fireEvent.blur(field('Late after'));
    expect(field('Late after').value).toBe('1 day');
    expect(latest).toMatchObject({ monthlyRent: '1650.5', graceDays: 1 });
  });

  it('offers every due day the ledger can bill', () => {
    show();
    expect(screen.getAllByRole('option')).toHaveLength(28);
  });

  it('prorates a month that isn’t whole, and any last one where the lease goes on', () => {
    const first = () => toggle(/^Prorate first month/);
    const last = () => toggle(/^Prorate last month/);
    // From January 15 on, and two weeks of the January after.
    const update = show();
    expect(first().textContent).toBe('Prorate first month$877.42');
    expect(last().textContent).toBe('Prorate last month$722.58');
    fireEvent.click(last());
    expect(update).toHaveBeenCalledWith({ prorateLastMonth: false });
    cleanup();
    // The rent alone, as the wording says it.
    const parking = { id: 'parking', name: 'Parking', cents: 5_000, from: null, until: null };
    show({ ...draft, extras: [parking] });
    expect(first().textContent).toBe('Prorate first month$877.42');
    cleanup();
    show({ ...draft, prorateFirstMonth: false, prorateLastMonth: false });
    expect(first().textContent).toBe('Prorate first monthFirst rent Feb 1');
    expect(isOn(/^Prorate last month/)).toBe(false);
    expect(last().textContent).toBe('Prorate last month$1,600.00');
    cleanup();
    // Nobody knows yet when they will leave.
    show(settle({ ...draft, startDate: '2035-02-01', options: ['auto-renew'] }));
    expect(last().textContent).toBe('Prorate last month');
    expect(screen.queryByRole('switch', { name: /Prorate first month/ })).toBeNull();
  });

  it('turns a fee on with its amount and off without one', () => {
    const update = show();
    type('Move-in', '150');
    expect(update).toHaveBeenLastCalledWith({ moveInFee: '150', moveInFeeEnabled: true });
    type('Late fee', '');
    expect(update).toHaveBeenLastCalledWith({ lateFee: '', lateFeeEnabled: false });
  });

  it('links every amount error to its field', () => {
    const errors = {
      moveInFee: 'Enter a move-in fee greater than zero.',
      graceDays: 'Enter 0 to 31 days.',
      lateFee: 'Enter a valid late fee.',
      monthlyRent: 'Enter a monthly rent greater than zero.',
    };
    show(draft, errors);
    for (const [label, message] of [
      ['Move-in', errors.moveInFee],
      ['Late after', errors.graceDays],
      ['Late fee', errors.lateFee],
      ['Each month', errors.monthlyRent],
    ]) {
      expect(field(label).getAttribute('aria-invalid')).toBe('true');
      expect(errorOf(label)).toBe(message);
    }
  });

  it('says when an amount is past the state’s limit and brings it back in one click', () => {
    // California limits most deposits to one month’s rent.
    const update = show(leaseDraft({ propertyState: 'CA', deposit: '5000' }));
    fireEvent.click(screen.getByRole('button', { name: 'Use $1,600.00' }));
    expect(update).toHaveBeenCalledWith({ deposit: '1600.00' });
    expect(screen.getByRole('link', { name: /Cal\. Civ\. Code/ })).toBeTruthy();
  });
});

describe('living here', () => {
  const living = (props: PartProps & { change: Change }) => (
    <Living {...props} agreement={agreementOf(props.draft)} />
  );
  const forbids = (id: string) =>
    agreementOf(latest)?.terms.some((term) => term.included && term.id.startsWith(id));

  it('asks about pets only where they are allowed', () => {
    render(<Live part={living} />);
    expect(screen.queryByLabelText('Approved pets')).toBeNull();
    fireEvent.click(toggle('Pets'));
    type('Approved pets', 'one cat');
    type('Pet deposit', '250');
    expect(latest).toMatchObject({ petDeposit: '250', petDepositEnabled: true });
    fireEvent.click(toggle('Pets'));
    // The deposit goes with the pets.
    expect(latest.petDepositEnabled).toBe(false);
    expect(screen.queryByLabelText('Pet deposit')).toBeNull();
  });

  it('forbids smoking and subletting with a clause, and allows them without one', () => {
    render(<Live part={living} />);
    // This template says nothing about either.
    expect([isOn('Smoking'), isOn('Subletting')]).toEqual([true, true]);
    fireEvent.click(toggle('Smoking'));
    fireEvent.click(toggle('Subletting'));
    expect([isOn('Smoking'), isOn('Subletting')]).toEqual([false, false]);
    expect([forbids('smoke-free'), forbids('subletting')]).toEqual([true, true]);
    fireEvent.click(toggle('Smoking'));
    expect(isOn('Smoking')).toBe(true);
    expect([forbids('smoke-free'), forbids('subletting')]).toEqual([false, true]);
    // The same clause comes back, not a second one.
    fireEvent.click(toggle('Smoking'));
    expect(
      agreementOf(latest)?.terms.filter((term) => term.id.startsWith('smoke-free')),
    ).toHaveLength(1);
  });

  it('has no switch for what another clause already settles', () => {
    const own = (id: string, title: string, body: string): TemplateItem => ({
      id,
      section: 'CLAUSE',
      title,
      body,
      order: 50,
      required: false,
      includeWhen: 'ALWAYS',
    });
    const template = smallLease([
      own('porch', 'Smoking', 'Tenant may smoke on the porch only.'),
      own('garden', 'Garden', 'Tenant waters the garden.'),
    ]);
    render(<Live part={living} start={settle({ ...draft, template })} />);
    expect(screen.queryByRole('switch', { name: 'Smoking' })).toBeNull();
    expect(isOn('Subletting')).toBe(true);
    cleanup();
    // Without that clause there is a yes or no again.
    const without = { porch: { included: false } };
    render(<Live part={living} start={settle({ ...draft, template, termOverrides: without })} />);
    expect(isOn('Smoking')).toBe(true);
  });

  it('gives each utility one payer', () => {
    render(<Live part={(props) => <Utilities {...props} />} />);
    const pay = (utility: string, payer: string) =>
      fireEvent.click(
        within(screen.getByRole('radiogroup', { name: utility })).getByRole('radio', {
          name: payer,
        }),
      );
    pay('Water', 'Landlord');
    pay('Electricity', 'Landlord');
    expect(latest).toMatchObject({
      tenantUtilities: [],
      landlordUtilities: ['Electricity', 'Water'],
    });
    pay('Water', 'Tenant');
    expect(latest).toMatchObject({
      tenantUtilities: ['Water'],
      landlordUtilities: ['Electricity'],
    });
    pay('Water', 'None');
    expect(latest.tenantUtilities).toEqual([]);
  });

  it('keeps an appliance an earlier lease named', () => {
    const start = leaseDraft({ appliances: ['Wine cooler'] });
    render(<Live start={start} part={(props) => <Home {...props} />} />);
    fireEvent.click(chip('Stove'));
    expect(latest.appliances).toEqual(['Stove', 'Wine cooler']);
    fireEvent.click(chip('Wine cooler'));
    fireEvent.click(chip('Shared laundry'));
    expect(latest).toMatchObject({ appliances: ['Stove'], sharedLaundry: true });
  });
});

describe('the page', () => {
  const show = (overrides = {}) =>
    render(
      <ToastProvider>
        <LeaseEditor {...editorProps(overrides)} />
      </ToastProvider>,
    );
  const paper = () => screen.getByRole('article');

  it('names the home and shows the lease with its terms', () => {
    show({ leaseId: null, savedAt: null, draft: leaseDraft({ startDate: '2035-01-15' }) });
    expect(screen.getByRole('region', { name: 'Create lease' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent?.trim()).toBe('Synthetic Court 2');
    // Nothing is stored yet, so nothing says it is.
    expect(screen.getByRole('status').textContent).toBe('');
    const terms = within(screen.getByRole('complementary', { name: 'Terms' }));
    expect(terms.getAllByRole('heading', { level: 2 }).map((name) => name.textContent)).toEqual([
      'Tenant',
      'Dates',
      'Rent',
      'Living here',
      'Clauses',
    ]);
    expect(plain(paper().textContent)).toContain('January 15, 2035 to January 14, 2036');
    expect(paper().textContent).toContain('$2,477.42');
  });

  it('marks what a control sets, and leads from a value on the paper to its control', () => {
    show();
    const marked = () =>
      [...paper().querySelectorAll('[data-at]')].map((value) => plain(value.textContent));
    fireEvent.focus(field('Each month'));
    expect(marked()).toEqual(['$1,600.00']);
    fireEvent.focus(field('Starts'));
    expect(marked()).toEqual(['January 1, 2035', 'January 1, 2035']);
    fireEvent.blur(field('Starts'));
    expect(marked()).toEqual([]);
    const term = within(paper().querySelector('dl')!);
    fireEvent.click(term.getByRole('button', { name: /^December.31,/ }));
    expect(document.activeElement).toBe(field('Ends'));
    fireEvent.click(term.getByRole('button', { name: 'Tenant' }));
    expect(document.activeElement).toBe(
      screen.getByRole('searchbox', { name: 'Search tenants by name or email' }),
    );
  });

  it('switches ready clauses on and off', () => {
    show();
    const pressed = (name: string) => chip(name).getAttribute('aria-pressed');
    const has = (text: string | RegExp) => within(paper()).queryByDisplayValue(text) !== null;
    expect(pressed('Parking')).toBe('false');
    expect(screen.queryByLabelText('Spaces')).toBeNull();
    fireEvent.click(chip('Parking'));
    expect(pressed('Parking')).toBe('true');
    expect(field('Spaces')).toBeTruthy();
    fireEvent.click(chip('Insurance'));
    expect(pressed('Insurance')).toBe('true');
    expect(has('Renters insurance')).toBe(true);
    fireEvent.click(chip('Insurance'));
    expect(pressed('Insurance')).toBe('false');
    expect(has('Renters insurance')).toBe(false);
    // Whoever pays is settled below; here it only comes and goes.
    expect(pressed('Utilities')).toBe('true');
    fireEvent.click(chip('Utilities'));
    expect(pressed('Utilities')).toBe('false');
    expect(screen.queryByRole('radiogroup', { name: 'Water', hidden: true })).toBeNull();
    fireEvent.click(chip('Utilities'));
    expect(screen.getByRole('radiogroup', { name: 'Water', hidden: true })).toBeTruthy();
  });

  it('writes a clause of your own', () => {
    show({ draft: leaseDraft(withTenant) });
    fireEvent.click(chip('Your own'));
    const title = within(paper()).getByRole('textbox', { name: 'Title of clause 6' });
    expect(document.activeElement).toBe(title);
    fireEvent.change(title, { target: { value: 'Garden' } });
    expect(within(paper()).getByRole('textbox', { name: 'Garden wording' })).toBeTruthy();
  });
});
