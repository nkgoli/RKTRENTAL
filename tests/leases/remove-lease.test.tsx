// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const remove = vi.hoisted(() => vi.fn());
vi.mock('@/app/(manager)/leases/actions', () => ({ removeLeaseAction: remove }));

import { RemoveLeaseButton } from '@/app/(manager)/leases/[id]/RemoveLeaseButton';

beforeEach(() => {
  remove.mockReset();
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

const show = (tenants: number, staying: string[], notes?: number) =>
  render(
    <RemoveLeaseButton
      leaseId="lease"
      placeLabel="Maple Court · Unit 1B"
      tenants={tenants}
      staying={staying}
      notes={notes}
    />,
  );
const ask = () => userEvent.click(screen.getAllByRole('button', { name: 'Remove lease' })[0]);

it.each<[number, string[], string, number?]>([
  [1, [], 'Its tenant, charges and files go too.'],
  [2, [], 'Its tenants, charges and files go too.'],
  [2, ['Kim Lee'], 'Its tenants, charges and files go too, except Kim Lee.'],
  [1, ['Kim Lee'], 'Its charges and files go too. Its tenant stays.'],
  [2, ['Kim Lee', 'Sam Lee'], 'Its charges and files go too. Its tenants stay.'],
  [1, [], 'Its tenant, charges, files and note go too.', 1],
  [2, ['Kim Lee'], 'Its tenants, charges, files and notes go too, except Kim Lee.', 2],
  [1, ['Kim Lee'], 'Its charges, files and notes go too. Its tenant stays.', 3],
])('says what goes with a lease of %i when %j stay', async (tenants, staying, words, notes) => {
  show(tenants, staying, notes);
  await ask();
  expect(screen.getByRole('dialog').textContent).toContain(
    `Maple Court · Unit 1B${words} This can’t be undone.`,
  );
});

it('keeps the question open and says why when the lease has to stay', async () => {
  remove.mockResolvedValue({ message: 'This lease is in use. Terminate it instead.' });
  show(1, []);
  await ask();
  expect(remove).not.toHaveBeenCalled();
  const confirm = () => screen.getAllByRole('button', { name: 'Remove lease' }).at(-1)!;
  await userEvent.click(confirm());
  expect((await screen.findByRole('alert')).textContent).toContain('This lease is in use.');
  expect(Object.fromEntries(remove.mock.lastCall![1] as FormData)).toEqual({ leaseId: 'lease' });
  // Asked again, it starts afresh.
  await waitFor(() => expect(confirm()).toHaveProperty('disabled', false));
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.getByRole('dialog', { hidden: true }).hasAttribute('open')).toBe(false);
  await ask();
  expect(screen.queryByRole('alert')).toBeNull();
});
