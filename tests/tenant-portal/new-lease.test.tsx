// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const answer = vi.hoisted(() => vi.fn());
vi.mock('@/app/(tenant)/home/actions', () => ({ answerOfferAction: answer }));

import { NewLease } from '@/app/(tenant)/home/NewLease';
import type { OfferedLease } from '@/lib/tenant-portal/core';
import { browserParts } from '../lease-editor/fixture';

const offer: OfferedLease = {
  ...{ id: 'o1', rentCents: 204_000, nowCents: 198_000, from: '2027-04-01', until: '2028-03-31' },
  extras: [],
  ...{ otherwise: 'Your lease ends Mar 31, 2027.', answer: null, answered: null },
};
const says = { ends: 'Ends March 31', from: 'April 1', until: 'Mar 31, 2028', answered: '' };
const show = (
  over: Partial<OfferedLease> = {},
  email: string | null = 'jo@example.com',
  words: Partial<typeof says> = {},
) =>
  render(
    <NewLease
      offer={{ ...offer, ...over }}
      manager={{ name: 'Jo', email, phone: null }}
      says={{ ...says, ...words }}
    />,
  );
const box = () => screen.getByRole('region', { name: 'New lease' });
/** What the page itself says: a closed dialog stays in it. */
const outside = () => {
  const copy = box().cloneNode(true) as HTMLElement;
  copy.querySelectorAll('dialog').forEach((dialog) => dialog.remove());
  return copy.textContent;
};
const see = async () => {
  await userEvent.click(within(box()).getByRole('button', { name: 'See the offer' }));
  return screen.getByRole('dialog', { name: 'New lease' });
};
const press = (part: HTMLElement, name: string) =>
  userEvent.click(within(part).getByRole('button', { name }));

beforeEach(() => {
  vi.resetAllMocks();
  browserParts();
});
afterEach(() => {
  cleanup();
  window.location.hash = '';
});

it('has the new rent beside the old one, and takes a yes', async () => {
  show();
  expect(box().id).toBe('offer');
  expect(outside()).toBe('New leaseEnds March 31$2,040 a month from April 1See the offer');
  const dialog = await see();
  expect(dialog.querySelector('dl')?.textContent).toBe(
    'Rent$2,040 a month$1,980 nowStartsApril 1EndsMar 31, 2028',
  );
  await press(dialog, 'Close');
  expect(answer).not.toHaveBeenCalled();
  cleanup();

  // What is charged with the rent goes on with it.
  const extras = [
    { name: 'Parking', cents: 5_000 },
    { name: 'Loyalty', cents: -2_550 },
  ];
  show({ extras });
  expect((await see()).querySelector('dl')?.textContent).toBe(
    'Rent$2,040 a month$1,980 nowMonthly chargesParking $50Loyalty −$25.50StartsApril 1EndsMar 31, 2028',
  );
  cleanup();

  show();
  answer.mockResolvedValue(null);
  await press(await see(), 'Agree');
  expect(answer).toHaveBeenCalledExactlyOnceWith('o1', 'agreed');
  const said = await within(box()).findByRole('status');
  expect(said.textContent).toBe('Agreed');
  // Together with the answer: a moment later could be too early on a slow phone.
  expect(document.activeElement).toBe(said);
  expect(within(box()).getByText('The lease to sign comes next.')).toBeTruthy();
  expect(within(box()).queryByRole('button', { name: 'See the offer' })).toBeNull();
});

it('asks once more before it takes a no, and says who to talk to afterwards', async () => {
  show();
  answer.mockResolvedValue(null);
  await press(await see(), 'Decline');
  expect(answer).not.toHaveBeenCalled();
  const sure = screen.getByRole('dialog', { name: 'Decline the new lease?' });
  expect(sure.textContent).toContain('Your lease ends Mar 31, 2027.');
  await press(sure, 'Back');
  await press(screen.getByRole('dialog', { name: 'New lease' }), 'Decline');
  await press(screen.getByRole('dialog', { name: 'Decline the new lease?' }), 'Decline');
  expect(answer).toHaveBeenCalledExactlyOnceWith('o1', 'declined');
  expect((await within(box()).findByRole('status')).textContent).toBe('Declined');
  expect(within(box()).getByRole('link', { name: 'Jo' }).getAttribute('href')).toBe('/messages');
});

it('keeps the question when the answer was refused or did not arrive', async () => {
  show();
  answer.mockResolvedValueOnce({ problem: 'There is a newer offer.' });
  const dialog = await see();
  await press(dialog, 'Agree');
  expect((await within(dialog).findByRole('alert')).textContent).toContain(
    'There is a newer offer.',
  );
  // The answer is there a moment before the buttons can be used again.
  const ready = () =>
    waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Agree' })).toHaveProperty(
        'disabled',
        false,
      ),
    );
  await ready();
  answer.mockRejectedValueOnce(new Error('offline'));
  await press(dialog, 'Agree');
  await waitFor(() =>
    expect(within(dialog).getByRole('alert').textContent).toContain('That didn’t work. Try again.'),
  );
  await ready();
  // Opened again it starts anew.
  await press(dialog, 'Close');
  expect(within(await see()).queryByRole('alert')).toBeNull();
});

it('opens by itself from the link in the email, while it has no answer', () => {
  window.location.hash = '#offer';
  show();
  expect(screen.getByRole('dialog', { name: 'New lease' })).toBeTruthy();
  cleanup();
  show({ answer: 'agreed' });
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('says when it was answered, and leaves out a rent that stays the same', async () => {
  show({ answer: 'agreed' }, null, { answered: 'December 22' });
  expect(within(box()).getByRole('status').textContent).toBe('Agreed December 22');
  cleanup();
  show({ answer: 'declined' }, null, { answered: 'December 22' });
  expect(outside()).toContain('Changed your mind? Ask Jo.');
  expect(within(box()).getByRole('link', { name: 'Jo' })).toBeTruthy();
  cleanup();
  show({ nowCents: 204_000 });
  expect((await see()).querySelector('dl')?.textContent).not.toContain('now');
});
