// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';

vi.mock('@/app/(manager)/leases/new/actions', () => ({
  saveLeaseDraftAction: vi.fn(),
  startLeaseAction: vi.fn(),
}));
vi.mock('@/app/(manager)/leases/actions', () => ({ deleteDraftLeaseAction: vi.fn() }));
vi.mock('@/components/upload', () => ({ FileUploader: () => <div>Upload files</div> }));

import { DetailsStep } from '@/components/lease-builder/DetailsStep';
import { LeaseBuilder } from '@/components/lease-builder/LeaseBuilder';
import { RentStep } from '@/components/lease-builder/RentStep';
import { TermStep } from '@/components/lease-builder/TermStep';
import type { StepProps } from '@/components/lease-builder/controls';
import { settle } from '@/lib/lease-create/draft-model';
import type { WizardDraft } from '@/lib/lease-create/types';
import { browserParts, builderProps, leaseDraft } from './fixture';

const draft = leaseDraft({ startDate: '2035-01-15' });
const today = '2034-12-01';

/** A step with a working draft behind it. */
function Live({
  Step,
  start = draft,
  onDraft,
}: {
  Step: (props: StepProps) => React.ReactNode;
  start?: WizardDraft;
  onDraft?: (draft: WizardDraft) => void;
}) {
  const [value, setValue] = useState(start);
  return (
    <Step
      draft={value}
      errors={{}}
      update={(patch) => {
        const next = settle({ ...value, ...patch });
        setValue(next);
        onDraft?.(next);
      }}
    />
  );
}
const pick = (group: string, option: string) =>
  fireEvent.click(
    within(screen.getByRole('group', { name: group })).getByRole('radio', { name: option }),
  );

beforeEach(() => {
  browserParts();
});
afterEach(cleanup);

describe('term', () => {
  it('works out the end date for each length and asks for one only when it is custom', () => {
    render(<Live Step={TermStep} />);
    expect(screen.getByLabelText('Start date')).toHaveProperty('value', '2035-01-15');
    expect(screen.getByText('January 14, 2036')).toBeTruthy();
    expect(screen.queryByLabelText('End date')).toBeNull();
    pick('Length', 'Custom');
    // Starts from the date that was worked out.
    expect(screen.getByLabelText('End date')).toHaveProperty('value', '2036-01-14');
    pick('Length', 'Month to month');
    expect(screen.queryByLabelText('End date')).toBeNull();
    // A month-to-month lease has no end to plan for.
    expect(screen.queryByRole('group', { name: 'After the end date' })).toBeNull();
  });

  it('asks for the notice only when the lease goes on after its end date', () => {
    render(<Live Step={TermStep} />);
    expect(screen.queryByRole('group', { name: 'Notice to end' })).toBeNull();
    pick('After the end date', 'Continue month to month');
    expect(
      within(screen.getByRole('group', { name: 'Notice to end' })).getByRole('radio', {
        name: '60 days',
      }),
    ).toHaveProperty('checked', true);
  });

  it('links an error to its control', () => {
    const errors = { endDate: 'End date must be on or after start date.' };
    const custom = settle({ ...draft, endOption: 'custom', customEndDate: '2034-12-01' });
    render(<TermStep draft={custom} update={vi.fn()} errors={errors} />);
    const field = screen.getByLabelText('End date');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(field.getAttribute('aria-describedby')!)?.textContent).toBe(
      errors.endDate,
    );
  });
});

describe('rent', () => {
  const show = (value = draft, errors = {}) => {
    const update = vi.fn();
    render(<RentStep draft={value} update={update} errors={errors} today={today} />);
    return update;
  };

  it('offers every due day the ledger can bill', () => {
    show();
    expect(screen.getAllByRole('option')).toHaveLength(28);
  });

  it('totals everything due at move-in, including a first rent that falls on the start date', () => {
    show();
    const prorated = screen.getByTestId('charges-preview');
    expect(prorated.textContent).toContain('Prorated rent · January');
    expect(within(prorated).getByText('Due at move-in').parentElement?.textContent).toContain(
      '$2,477.42',
    );
    cleanup();
    show(settle({ ...draft, startDate: '2035-02-01' }));
    const receipt = screen.getByTestId('charges-preview');
    expect(receipt.textContent).toContain('February rent');
    expect(within(receipt).getByText('Due at move-in').parentElement?.textContent).toContain(
      '$3,200.00',
    );
    expect(within(receipt).getByText('Next rent').parentElement?.textContent).toContain(
      'March 1, 2035',
    );
    // There is nothing to prorate when the lease starts on the due day.
    expect(screen.queryByRole('switch', { name: /Prorate/ })).toBeNull();
  });

  it('prorates a last month that isn’t whole, and any where the lease goes on', () => {
    const last = () => screen.getByRole('switch', { name: /Prorate last month/ });
    // Two weeks of January 2036.
    const update = show();
    expect(last().textContent).toBe('Prorate last month$722.58');
    fireEvent.click(last());
    expect(update).toHaveBeenCalledWith({ prorateLastMonth: false });
    cleanup();
    show({ ...draft, prorateLastMonth: false });
    expect(last().getAttribute('aria-checked')).toBe('false');
    expect(last().textContent).toBe('Prorate last month$1,600.00');
    cleanup();
    // Nobody knows yet when they will leave.
    show(settle({ ...draft, startDate: '2035-02-01', options: ['auto-renew'] }));
    expect(last().textContent).toBe('Prorate last month');
    expect(screen.queryByRole('switch', { name: /Prorate first month/ })).toBeNull();
  });

  it('turns a fee on with its amount and off without one', () => {
    const update = show();
    fireEvent.change(screen.getByLabelText('Move-in fee'), { target: { value: '150' } });
    expect(update).toHaveBeenLastCalledWith({ moveInFee: '150', moveInFeeEnabled: true });
    fireEvent.change(screen.getByLabelText('Late fee'), { target: { value: '' } });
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
      ['Move-in fee', errors.moveInFee],
      ['Grace days', errors.graceDays],
      ['Late fee', errors.lateFee],
      ['Monthly rent', errors.monthlyRent],
    ]) {
      const field = screen.getByLabelText(label);
      expect(field.getAttribute('aria-invalid')).toBe('true');
      expect(document.getElementById(field.getAttribute('aria-describedby')!)?.textContent).toBe(
        message,
      );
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

describe('details', () => {
  it('asks about pets and parking only when the home has them', () => {
    let latest = draft;
    render(<Live Step={DetailsStep} onDraft={(next) => (latest = next)} />);
    expect(screen.queryByLabelText('Approved pets')).toBeNull();
    pick('Pets', 'Allowed');
    fireEvent.change(screen.getByLabelText('Approved pets'), { target: { value: 'one cat' } });
    fireEvent.change(screen.getByLabelText('Pet deposit'), { target: { value: '250' } });
    expect(latest).toMatchObject({ petDeposit: '250', petDepositEnabled: true });
    pick('Pets', 'Not allowed');
    // The deposit goes with the pets.
    expect(latest.petDepositEnabled).toBe(false);
    expect(screen.queryByLabelText('Spaces')).toBeNull();
    pick('Parking', 'Assigned');
    expect(screen.getByLabelText('Spaces')).toBeTruthy();
  });

  it('gives each utility one payer', () => {
    let latest = draft;
    render(<Live Step={DetailsStep} onDraft={(next) => (latest = next)} />);
    pick('Electricity', 'Landlord');
    expect(latest).toMatchObject({ tenantUtilities: [], landlordUtilities: ['Electricity'] });
    pick('Water', 'Tenant');
    expect(latest).toMatchObject({
      tenantUtilities: ['Water'],
      landlordUtilities: ['Electricity'],
    });
    pick('Water', 'None');
    expect(latest.tenantUtilities).toEqual([]);
  });
});

it('shows the steps, the save status and the lease beside the form', () => {
  render(<LeaseBuilder {...builderProps({ leaseId: null, savedAt: null, draft })} />);
  const steps = within(screen.getByRole('navigation', { name: 'Lease steps' }));
  expect(steps.getAllByRole('button').map((step) => step.textContent)).toEqual([
    'Term',
    'Rent',
    'People',
    'Details',
    'Agreement',
    'Review',
  ]);
  expect(steps.getByRole('button', { name: 'Term' }).getAttribute('aria-current')).toBe('step');
  expect(screen.getByRole('status').textContent).toBe('Not saved yet');
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Synthetic Court · Unit 2');
  const lease = screen.getByRole('region', { name: 'Lease preview' });
  expect(within(lease).getByText('January 15, 2035 to January 14, 2036')).toBeTruthy();
  expect(lease.textContent).toContain('$2,477.42');
  expect(screen.getByRole('button', { name: 'Back' })).toHaveProperty('disabled', true);
});
