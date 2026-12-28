// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PropertyForm } from '@/app/(manager)/properties/_components/PropertyForm';
import { createPropertyAction, savePropertyPageAction } from '@/app/(manager)/properties/actions';
import { parsePropertyInput } from '@/lib/properties/validation';
import { parseRoiInputs } from '@/lib/properties/roi-inputs';
import { propertyRoiPatch, valuesFrom } from '@/components/analysis/fields';
import { payload } from '../analysis/fixture';

vi.mock('@/app/(manager)/properties/actions', () => ({
  createPropertyAction: vi.fn(),
  savePropertyPageAction: vi.fn(),
}));
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(createPropertyAction).mockImplementation(async (_state, data) => {
    const parsed = parsePropertyInput(data);
    return parsed.ok ? { ok: true } : { errors: parsed.errors };
  });
  vi.mocked(savePropertyPageAction).mockImplementation(async (_state, data) => {
    const parsed = parseRoiInputs(data.get('roiInputs'));
    return parsed.success ? { ok: true } : { errors: parsed.errors };
  });
});
afterEach(cleanup);
function fill(name: string, value: string) {
  fireEvent.change(screen.getByLabelText(name, { exact: true }), { target: { value } });
}
function basics() {
  fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Optional ROI fixture' } });
  fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'MULTI_UNIT' } });
  fill('Street address', '1 Synthetic Lane');
  fill('City', 'Austin');
  fill('State', 'TX');
  fill('ZIP', '78701');
  fireEvent.change(screen.getByLabelText(/Number of units/), { target: { value: '4' } });
}
it.each([false, true])(
  'creates with optional ROI inputs (partial: %s) and retains explicit zero',
  async (partial) => {
    render(<PropertyForm owners={[]} cancelHref="/properties" />);
    basics();
    if (partial) {
      fill('Purchase price ($)', '250000');
      fill('Scheduled rent ($ / month)', '0');
      fill('Interest rate (%)', '5.5');
    }
    fireEvent.submit(screen.getByRole('button', { name: 'Add home' }).closest('form')!);
    await waitFor(() => expect(createPropertyAction).toHaveBeenCalledOnce());
    const parsed = parsePropertyInput(vi.mocked(createPropertyAction).mock.calls[0][1]);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw Error('Unexpected validation error');
    expect(parsed.data.roiInputs).toEqual(
      partial
        ? {
            version: 1,
            input: {
              purchase: { purchasePrice: 250000 },
              income: { monthlyRent: 0 },
              financing: { interestRate: 5.5 },
            },
            options: {},
          }
        : { version: 1, input: {}, options: {} },
    );
  },
);
it('keeps invalid optional text and opens/focuses its labeled correction after submission', async () => {
  render(<PropertyForm owners={[]} cancelHref="/properties" />);
  basics();
  fill('Interest rate (%)', 'not a rate');
  fireEvent.submit(screen.getByRole('button', { name: 'Add home' }).closest('form')!);
  const field = screen.getByLabelText('Interest rate (%)');
  await waitFor(() => expect(document.activeElement).toBe(field));
  expect((field as HTMLInputElement).value).toBe('not a rate');
  expect(field.closest('details')?.open).toBe(true);
  expect(screen.getByRole('link', { name: /Interest rate.*Enter a number/ })).toBeTruthy();
});
it('uses the cash choice without inventing loan terms or a down payment assumption', () => {
  render(<PropertyForm owners={[]} cancelHref="/properties" />);
  fireEvent.click(screen.getByText('Pay in cash · No loan'));
  expect(
    (screen.getByLabelText('Loan amount ($, overrides down payment)') as HTMLInputElement).value,
  ).toBe('0');
  expect((screen.getByLabelText('Down payment (%)') as HTMLInputElement).value).toBe('');
  expect((screen.getByLabelText('Interest rate (%)') as HTMLInputElement).value).toBe('');
});
it('prefills the combined edit form and distinguishes clear, zero and unchanged values', async () => {
  const initial = propertyRoiPatch(valuesFrom(payload()));
  render(
    <PropertyForm
      owners={[]}
      cancelHref="/properties/test-home"
      initial={{
        id: 'test-home',
        name: 'Saved home',
        type: 'SINGLE_UNIT',
        street: '1 Test',
        city: 'Austin',
        state: 'TX',
        postalCode: '78701',
        yearBuilt: 2000,
        hasSharedLaundry: false,
        isFloodZone: true,
        ownerId: null,
        unitCount: 1,
        roiInputs: initial,
      }}
    />,
  );
  expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe('Saved home');
  expect((screen.getByLabelText('Purchase price ($)') as HTMLInputElement).value).toBe('100000');
  expect((screen.getByLabelText('Other income ($ / month)') as HTMLInputElement).value).toBe('0');
  fill('Scheduled rent ($ / month)', '0');
  fill('Property tax ($ / year)', '');
  fill('Purchase price ($)', '');
  fireEvent.submit(screen.getByRole('button', { name: 'Save property' }).closest('form')!);
  await waitFor(() => expect(savePropertyPageAction).toHaveBeenCalledOnce());
  const data = vi.mocked(savePropertyPageAction).mock.calls[0][1];
  expect(data.get('propertyId')).toBe('test-home');
  expect(data.get('changedBasics')).toBe('[]');
  expect(JSON.parse(String(data.get('roiInputs')))).toEqual({
    version: 1,
    input: { income: { monthlyRent: 0 } },
    options: {},
    cleared: ['input.purchase.purchasePrice', 'input.expenses.propertyTax'],
  });
});
it('keeps what a building has beside its other facts, and sends only what was changed', async () => {
  render(
    <PropertyForm
      owners={[]}
      cancelHref="/properties/test-home"
      initial={{
        ...{ id: 'test-home', name: 'Saved home', type: 'MULTI_UNIT', unitCount: 4 },
        ...{ street: '1 Test', city: 'Austin', state: 'TX', postalCode: '78701' },
        ...{ yearBuilt: 2000, ownerId: null, hasSharedLaundry: false, isFloodZone: true },
        roiInputs: { version: 1, input: {}, options: {} },
      }}
    />,
  );
  const tick = (name: string) => screen.getByRole<HTMLInputElement>('checkbox', { name });
  expect([tick('Shared laundry').checked, tick('Flood zone').checked]).toEqual([false, true]);
  const save = async () => {
    vi.mocked(savePropertyPageAction).mockClear();
    fireEvent.submit(screen.getByRole('button', { name: 'Save property' }).closest('form')!);
    await waitFor(() => expect(savePropertyPageAction).toHaveBeenCalledOnce());
    const data = vi.mocked(savePropertyPageAction).mock.calls[0][1];
    const read = parsePropertyInput(data);
    return [
      data.get('changedBasics'),
      read.ok && [read.data.hasSharedLaundry, read.data.isFloodZone],
    ];
  };
  fireEvent.click(tick('Shared laundry'));
  expect(await save()).toEqual(['["hasSharedLaundry"]', [true, true]]);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save property' })).toBeTruthy());
  fireEvent.click(tick('Shared laundry'));
  fireEvent.click(tick('Flood zone'));
  expect(await save()).toEqual(['["isFloodZone"]', [false, false]]);
});
it('keeps the owner and the ticks as they were chosen when the save is refused', async () => {
  render(
    <PropertyForm
      owners={[{ id: 'ada', name: 'Ada Vale' }]}
      cancelHref="/properties/test-home"
      initial={{
        ...{ id: 'test-home', name: 'Saved home', type: 'MULTI_UNIT', unitCount: 4 },
        ...{ street: '1 Test', city: 'Austin', state: 'TX', postalCode: '78701' },
        ...{ yearBuilt: 2000, ownerId: 'ada', hasSharedLaundry: false, isFloodZone: true },
        roiInputs: { version: 1, input: {}, options: {} },
      }}
    />,
  );
  vi.mocked(savePropertyPageAction).mockResolvedValue({ errors: { yearBuilt: 'Not a year' } });
  const owner = screen.getByRole<HTMLSelectElement>('combobox', { name: /^Owner/ });
  const ticks = () =>
    screen.getAllByRole<HTMLInputElement>('checkbox').map(({ checked }) => checked);
  fireEvent.change(owner, { target: { value: '' } });
  screen.getAllByRole('checkbox').forEach((tick) => fireEvent.click(tick));
  fireEvent.submit(owner.closest('form')!);
  await screen.findByText('Not a year');
  expect([owner.value, ticks()]).toEqual(['', [true, false]]);
});
it('asks nothing about a building that is being added', () => {
  render(<PropertyForm owners={[]} cancelHref="/properties" />);
  expect(screen.queryByRole('checkbox', { name: 'Shared laundry' })).toBeNull();
  expect(screen.queryByRole('checkbox', { name: 'Flood zone' })).toBeNull();
});
it('provides Cancel navigation without submitting the form', () => {
  render(<PropertyForm owners={[]} cancelHref="/properties?filter=multi" />);
  basics();
  const cancel = screen.getByRole('link', { name: 'Cancel' });
  expect(cancel.getAttribute('href')).toBe('/properties?filter=multi');
  expect(createPropertyAction).not.toHaveBeenCalled();
});

it('starts multi-unit count blank, requires a positive count, and opens optional ROI sections', async () => {
  render(<PropertyForm owners={[]} cancelHref="/properties" />);
  fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'MULTI_UNIT' } });
  const units = screen.getByLabelText(/Number of units/) as HTMLInputElement;
  expect(units.value).toBe('');
  expect(units.min).toBe('1');
  expect(screen.getByLabelText('Purchase price ($)').closest('details')?.open).toBe(true);
  fireEvent.submit(screen.getByRole('button', { name: 'Add home' }).closest('form')!);
  await waitFor(() => expect(units.getAttribute('aria-invalid')).toBe('true'));
  expect(createPropertyAction).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'SINGLE_UNIT' } });
  expect(screen.queryByLabelText(/units/i)).toBeNull();
});
