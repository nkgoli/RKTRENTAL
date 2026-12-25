// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  set: vi.fn(),
  save: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('@/app/(manager)/payments/settings/actions', async (load) => {
  const real = await load<typeof import('@/app/(manager)/payments/settings/actions')>();
  return { setLateFeesAction: mocks.set.mockImplementation(real.setLateFeesAction) };
});
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/auth/access', () => ({
  requireManagerRole: async () => ({ organizationId: 'org', role: 'MANAGER' }),
}));
vi.mock('@/lib/ledger/automatic-fees', () => ({ setLateFees: mocks.save }));
vi.mock('@/components/ui/Toast', () => ({ useToast: () => mocks.toast }));
import { setLateFeesAction } from '@/app/(manager)/payments/settings/actions';
import { PaymentSettings } from '@/components/payments/PaymentSettings';
import type { LeaseFee } from '@/lib/ledger/automatic-fees';

const lease = (over: Partial<LeaseFee> = {}): LeaseFee => ({
  leaseId: 'elm',
  tenant: 'Alex Rivera',
  home: 'Maple Court · Unit 3A',
  graceDays: 5,
  leaseGraceDays: 5,
  cents: 7_500,
  leaseCents: 7_500,
  ...over,
});
const lateFees = () => screen.getByRole('switch', { name: 'Automatic late fees' });
const isOn = () => lateFees().getAttribute('aria-checked') === 'true';

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('automatic late fees', () => {
  it('say when they are added, and since when they are', () => {
    const { rerender } = render(<PaymentSettings since={null} leases={[]} />);
    const row = () => screen.getByRole('list', { name: 'Payment settings' }).textContent;
    expect(row()).toBe('Automatic late fees · the day after the grace period');
    expect(isOn()).toBe(false);
    rerender(<PaymentSettings since="2026-12-26T17:00:00.000Z" leases={[]} />);
    expect(row()).toBe('Automatic late fees · the day after the grace period · since Dec 26, 2026');
    expect(isOn()).toBe(true);
    // Without a lease there is nothing more to say.
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('are turned on and off for the landlord who is signed in', async () => {
    const { rerender } = render(<PaymentSettings since={null} leases={[]} />);
    await userEvent.click(lateFees());
    expect(mocks.save).toHaveBeenLastCalledWith('org', true);
    expect(mocks.toast.success).toHaveBeenLastCalledWith('Automatic late fees are on');
    rerender(<PaymentSettings since="2026-12-26T17:00:00.000Z" leases={[]} />);
    await userEvent.click(lateFees());
    expect(mocks.save).toHaveBeenLastCalledWith('org', false);
    expect(mocks.toast.success).toHaveBeenLastCalledWith('Automatic late fees are off');
  });

  it('stay as they were when that was not saved', async () => {
    render(<PaymentSettings since={null} leases={[]} />);
    mocks.save.mockRejectedValueOnce(new Error('offline'));
    await userEvent.click(lateFees());
    expect(mocks.toast.error).toHaveBeenLastCalledWith('That was not saved. Try again.');
    await waitFor(() => expect(isOn()).toBe(false));
    expect(await setLateFeesAction('yes' as never)).toHaveProperty('problem');
    expect(mocks.save).toHaveBeenCalledOnce();
    expect(mocks.toast.success).not.toHaveBeenCalled();
  });
});

describe('what each lease charges', () => {
  it('is its own fee, or what the law of its state makes of it', () => {
    render(
      <PaymentSettings
        since={null}
        leases={[
          lease(),
          lease({ leaseId: 'maine', graceDays: 15, cents: 6_940, home: '18 Elm Street' }),
          lease({ leaseId: 'none', graceDays: 2, leaseGraceDays: 1, cents: 0, leaseCents: 0 }),
        ]}
      />,
    );
    const table = screen.getByRole('table');
    const rows = within(table).getAllByRole('row').slice(1);
    const cells = (row: HTMLElement) =>
      within(row)
        .getAllByRole('cell')
        .map(({ textContent }) => textContent);
    expect(rows.map(cells)).toEqual([
      ['Maple Court · Unit 3A', '5 days of grace', '$75'],
      ['18 Elm Street', '15 days of grace5 in the lease', '$69.40$75 in the lease'],
      // The law only says something about it where there is a fee.
      ['Maple Court · Unit 3A', '1 day of grace', 'None'],
    ]);
    expect(within(rows[0]).getByRole('link', { name: 'Alex Rivera' }).getAttribute('href')).toBe(
      '/leases/elm',
    );
  });
});
