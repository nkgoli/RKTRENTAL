// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApplicantForm } from '@/components/applications/ApplicantForm';
import { pressButton } from '../press';

const ask = vi.fn<typeof fetch>();
const answer = (body: object, status = 200) =>
  ask.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
const reload = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', ask);
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, reload },
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const show = (draft = {}) =>
  render(<ApplicantForm token="t" name="Mei Lin" email="mei@example.com" draft={draft} />);
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const sent = () => JSON.parse(ask.mock.lastCall![1]!.body as string);

it('has everything on one page, with what was written down before', async () => {
  show({ phone: '512 555 0199', monthlyIncome: '5200', moveInDate: '2027-01-20' });
  expect(screen.getAllByRole('textbox').map((one) => (one as HTMLInputElement).value)).toEqual([
    'Mei Lin',
    'mei@example.com',
    '512 555 0199',
    '5200',
  ]);
  expect(field('Moving in').value).toBe('2027-01-20');
  // Only the property manager can change where the link went.
  expect(field('Email').readOnly).toBe(true);
  await userEvent.click(screen.getByRole('checkbox', { name: 'These details are accurate' }));
  answer({ submitted: true });
  await pressButton('Apply');
  expect(sent()).toEqual({
    ...{ token: 't', intent: 'submit', fullName: 'Mei Lin', phone: '512 555 0199' },
    ...{ monthlyIncome: '5200', moveInDate: '2027-01-20', confirmed: true },
  });
  await waitFor(() => expect(reload).toHaveBeenCalledOnce());
  // Until the page is there, nothing can be sent twice.
  expect(screen.getByRole('button', { name: 'Sending…' })).toHaveProperty('disabled', true);
});

it('keeps a draft, finished or not', async () => {
  show();
  await userEvent.type(field('Phone'), '512');
  answer({ saved: true });
  await pressButton('Save draft');
  expect(await screen.findByText('Draft saved. This link opens it again.')).toBeTruthy();
  expect(sent()).toMatchObject({ intent: 'save', phone: '512', confirmed: false });
  expect(reload).not.toHaveBeenCalled();
});

it.each([
  ['fullName', 'Full name'],
  ['phone', 'Phone'],
  ['moveInDate', 'Moving in'],
  ['monthlyIncome', 'Monthly income before taxes'],
  ['confirmed', 'These details are accurate'],
])('says what is wrong with %s where it stands', async (name, label) => {
  show();
  answer({ error: 'Look at this.', field: name }, 400);
  await pressButton('Apply');
  expect((await screen.findByText('Look at this.')).className).toContain('error');
  await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(label)));
  expect(screen.getAllByRole('alert')).toHaveLength(1);
});

it('says above the form what is about all of it, and when nothing came back', async () => {
  show();
  answer({ error: 'This invitation is no longer available.' }, 409);
  await pressButton('Apply');
  expect(await screen.findByText('This invitation is no longer available.')).toBeTruthy();
  ask.mockRejectedValueOnce(new Error('offline'));
  await pressButton('Apply');
  expect(await screen.findByText('That didn’t work. Try again.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Apply' })).toHaveProperty('disabled', false);
});
