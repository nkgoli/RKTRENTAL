// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AddUnitForm } from '@/app/(manager)/properties/_components/UnitForm';
import { AddPropertyForm } from '@/app/(manager)/properties/_components/PropertyForm';
import { createPropertyAction, type FormState } from '@/app/(manager)/properties/actions';
import { browserParts } from '../lease-editor/fixture';

vi.mock('@/app/(manager)/properties/actions', () => ({
  createUnitAction: vi.fn(async () => ({
    errors: { number: 'Enter a unit number.' },
    message: 'Please fix the highlighted fields.',
  })),
  createPropertyAction: vi.fn(async () => ({
    errors: { street: 'Street address is required' },
    message: 'Please fix the highlighted fields.',
  })),
  setPropertyArchivedAction: vi.fn(),
}));
vi.mock('@/app/(manager)/owners/actions', () => ({
  saveOwnerAction: vi.fn(async (_: null, form: FormData) => ({
    owner: { id: 'zoe', name: String(form.get('name')), email: String(form.get('email')) },
  })),
}));
beforeEach(() => {
  vi.mocked(createPropertyAction).mockReset().mockResolvedValue({
    errors: { street: 'Street address is required' },
    message: 'Please fix the highlighted fields.',
  });
});
afterEach(cleanup);

describe('property and unit form validation', () => {
  it('shows saving and prevents duplicate submissions until the action returns', async () => {
    let finish!: (value: FormState) => void;
    vi.mocked(createPropertyAction).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const cancel = vi.fn();
    render(<AddPropertyForm owners={[]} onCancel={cancel} />);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(cancel).toHaveBeenCalledOnce();
    const input = screen.getByRole('textbox', { name: 'Street address' });
    fireEvent.submit(input.closest('form')!);
    await waitFor(() => expect(createPropertyAction).toHaveBeenCalledOnce());
    try {
      await waitFor(() => {
        expect((screen.getByRole('button', { name: 'Saving…' }) as HTMLButtonElement).disabled).toBe(true);
        expect(input.closest('form')?.getAttribute('aria-busy')).toBe('true');
      });
    } finally {
      await act(async () => finish({ errors: { street: 'Street address is required' } }));
    }
    await waitFor(() =>
      expect(
        (screen.getByRole('button', { name: 'Save property' }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
  });
  it('associates the unit error with its field after a rejected submission', async () => {
    browserParts();
    render(<AddUnitForm propertyId="isolated-fixture" onClose={() => {}} />);
    const input = screen.getByRole('textbox', { name: 'Unit number' }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '6A' } });
    fireEvent.submit(input.closest('form')!);
    await waitFor(() => expect(input.getAttribute('aria-invalid')).toBe('true'));
    expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toBe(
      'Enter a unit number.',
    );
    await waitFor(() => expect(document.activeElement).toBe(input));
    // What was typed is still there to correct.
    expect(input.value).toBe('6A');
  });

  it('starts with a single home, says what is missing and keeps what was typed', async () => {
    render(<AddPropertyForm owners={[]} onCancel={() => {}} />);
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Type' }).value).toBe(
      'SINGLE_UNIT',
    );
    // It has one unit: nothing to count.
    expect(screen.queryByLabelText(/units/i)).toBeNull();
    const input = screen.getByRole('textbox', { name: 'Street address' });
    fireEvent.change(screen.getByRole('textbox', { name: 'City' }), {
      target: { value: 'Retained city' },
    });
    fireEvent.submit(input.closest('form')!);
    await waitFor(() => expect(input.getAttribute('aria-invalid')).toBe('true'));
    expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toBe(
      'Street address is required',
    );
    await waitFor(() => expect(document.activeElement).toBe(input));
    expect((screen.getByRole('textbox', { name: 'City' }) as HTMLInputElement).value).toBe(
      'Retained city',
    );
  });

  it('shows the street address as the name it will have', () => {
    render(<AddPropertyForm owners={[]} onCancel={() => {}} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Street address' }), {
      target: { value: '12 Oak St ' },
    });
    const name = screen.getByRole<HTMLInputElement>('textbox', { name: /^Name/ });
    expect(name).toMatchObject({ placeholder: '12 Oak St', value: '', required: false });
  });

  it('takes a new owner without leaving the property', async () => {
    browserParts();
    const olive = { id: 'olive', name: 'Olive', email: 'olive@example.test' };
    render(<AddPropertyForm owners={[olive]} onCancel={() => {}} />);
    const type = (name: string, value: string) =>
      fireEvent.change(screen.getByRole('textbox', { name }), { target: { value } });
    type('City', 'Retained city');
    fireEvent.click(screen.getByRole('button', { name: 'New owner' }));
    const dialog = screen.getByRole('dialog', { name: 'New owner' });
    type('Name', 'Zoe');
    type('Email', 'zoe@example.test');
    fireEvent.submit(dialog.querySelector('form')!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(createPropertyAction).not.toHaveBeenCalled();

    const owner = screen.getByRole<HTMLSelectElement>('combobox', { name: /^Owner/ });
    expect([...owner.options].map((option) => option.text)).toEqual(['No owner', 'Olive', 'Zoe']);
    expect(owner.value).toBe('zoe');
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'City' }).value).toBe(
      'Retained city',
    );
  });
});
