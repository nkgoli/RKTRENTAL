// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const answer = vi.hoisted(() => vi.fn());
vi.mock('@/app/(tenant)/home/actions', () => ({ answerOfferAction: answer }));

import { NewLease } from '@/app/(tenant)/home/NewLease';
import type { OfferedLease } from '@/lib/tenant-portal/core';

const offer: OfferedLease = {
  ...{ id: 'o1', rentCents: 204_000, nowCents: 198_000, from: '2027-04-01', until: '2028-03-31' },
  ...{ otherwise: 'Your lease ends Mar 31, 2027.', answer: null, answered: null },
};
const show = (over: Partial<OfferedLease> = {}, email: string | null = 'jo@example.com') =>
  render(<NewLease offer={{ ...offer, ...over }} manager={{ name: 'Jo', email }} />);
const box = () => screen.getByRole('region', { name: 'New lease' });
const press = async (name: string) => {
  await userEvent.click(within(box()).getByRole('button', { name }));
  return screen.getByRole('dialog');
};

beforeEach(() => {
  vi.resetAllMocks();
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

it('has the new rent beside the old one, and asks before it takes a yes', async () => {
  show();
  expect(box().id).toBe('offer');
  expect(box().textContent).toMatch(
    /^New lease\$2,040 a month\$1,980 nowApr 1, 2027 – Mar 31, 2028DeclineAgree/,
  );
  const sure = await press('Agree');
  expect(sure.textContent).toContain('$2,040 a month, Apr 1, 2027 – Mar 31, 2028');
  await userEvent.click(within(sure).getByRole('button', { name: 'Cancel' }));
  expect(answer).not.toHaveBeenCalled();

  answer.mockResolvedValue(null);
  await userEvent.click(within(await press('Agree')).getByRole('button', { name: 'Agree' }));
  expect(answer).toHaveBeenCalledExactlyOnceWith('o1', 'agreed');
  await waitFor(() => expect(within(box()).getByRole('status').textContent).toBe('Agreed'));
  expect(within(box()).getByText('The lease to sign comes next.')).toBeTruthy();
  expect(within(box()).queryByRole('button')).toBeNull();
});

it('says what happens after a no, and who to talk to', async () => {
  show();
  answer.mockResolvedValue(null);
  const sure = await press('Decline');
  expect(sure.textContent).toContain('Your lease ends Mar 31, 2027.');
  await userEvent.click(within(sure).getByRole('button', { name: 'Decline' }));
  expect(answer).toHaveBeenCalledExactlyOnceWith('o1', 'declined');
  await waitFor(() => expect(within(box()).getByRole('status').textContent).toBe('Declined'));
  expect(within(box()).getByRole('link', { name: 'Jo' }).getAttribute('href')).toBe(
    'mailto:jo@example.com',
  );
});

it('keeps the question when the answer was refused or did not arrive', async () => {
  show();
  answer.mockResolvedValueOnce({ problem: 'There is a newer offer.' });
  await userEvent.click(within(await press('Agree')).getByRole('button', { name: 'Agree' }));
  expect((await within(box()).findByRole('alert')).textContent).toContain(
    'There is a newer offer.',
  );
  answer.mockRejectedValueOnce(new Error('offline'));
  await userEvent.click(within(await press('Agree')).getByRole('button', { name: 'Agree' }));
  await waitFor(() =>
    expect(within(box()).getByRole('alert').textContent).toContain('That didn’t work. Try again.'),
  );
  expect(within(box()).getByRole('button', { name: 'Agree' })).toHaveProperty('disabled', false);
});

it('says when it was answered, and leaves out a rent that stays the same', () => {
  show({ answer: 'agreed', answered: '2026-12-22', nowCents: 204_000 }, null);
  expect(within(box()).getByRole('status').textContent).toBe('Agreed Dec 22');
  expect(within(box()).queryByText(/ now$/)).toBeNull();
  cleanup();
  show({ answer: 'declined', answered: '2026-12-22' }, null);
  expect(box().textContent).toContain('Changed your mind? Ask Jo.');
  expect(within(box()).queryByRole('link')).toBeNull();
});
