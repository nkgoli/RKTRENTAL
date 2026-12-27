// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  done: vi.fn(),
  cancel: vi.fn(),
  send: vi.fn<(url: string, init: { body: FormData }) => Promise<unknown>>(),
}));
vi.mock('@/app/(manager)/properties/home-actions', () => ({ addTenantsAction: mocks.save }));

import { TenantsForm } from '@/components/homes/TenantsForm';
import { ToastProvider } from '@/components/ui';
import { vacant } from './sample';

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ now: new Date('2026-12-24T12:00:00'), toFake: ['Date'] });
  vi.stubGlobal('fetch', mocks.send);
  mocks.save.mockResolvedValue({ saved: true, leaseId: 'lease', emails: [] });
  mocks.send.mockResolvedValue({ ok: true });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const page = (email = true) => (
  <ToastProvider>
    <TenantsForm home={vacant('1b')} email={email} done={mocks.done} cancel={mocks.cancel} />
  </ToastProvider>
);
const show = (email = true) => render(page(email));
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
/** Dates are typed whole: jsdom has no parts of them. */
const date = async (name: string, value: string) => {
  await userEvent.clear(field(name));
  await userEvent.type(field(name), value);
};
const charged = () =>
  [...screen.getByLabelText<HTMLSelectElement>('Charge rent from').options].map(({ text }) => text);
const sent = () => {
  const [home, data] = mocks.save.mock.lastCall! as [string, FormData];
  return { home, ...Object.fromEntries([...data.keys()].map((key) => [key, data.getAll(key)])) };
};

describe('tenants with a signed lease', () => {
  it('are saved with their home and what the lease says', async () => {
    show();
    await userEvent.type(field('Name'), 'Dana Whitfield');
    await date('Starts', '2025-09-01');
    await date('Ends', '2027-08-31');
    // What is asked for the home is there already.
    expect(field('Each month').value).toBe('1850');
    await userEvent.type(field('Deposit'), '1500');
    await press('Save tenant');
    await waitFor(() => expect(mocks.done).toHaveBeenCalledOnce());
    expect(sent()).toEqual({
      home: '1b',
      name: ['Dana Whitfield'],
      email: [''],
      phone: [''],
      startDate: ['2025-09-01'],
      endDate: ['2027-08-31'],
      goesOn: ['on'],
      monthlyRent: ['1850'],
      rentDueDay: ['1'],
      chargedFrom: ['2027-01-01'],
      deposit: ['1500'],
      depositPaid: ['on'],
      graceDays: ['5'],
      lateFee: [''],
    });
    expect(screen.getByText('Tenant added')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'View' }).getAttribute('href')).toBe('/leases/lease');
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('are charged from the next rent on, or from one that is still open', async () => {
    show();
    expect(screen.queryByLabelText('Charge rent from')).toBeNull();
    await date('Starts', '2026-10-10');
    await date('Ends', '2027-10-09');
    // What each choice makes them owe today is said beside it.
    expect(charged()).toEqual([
      'Jan 1, 2027',
      'Dec 1 · $1,850 due',
      'Nov 1 · $3,700 due',
      'Oct 10 · $5,012.90 due',
    ]);
    await userEvent.selectOptions(field('Charge rent from'), 'Dec 1 · $1,850 due');
    await userEvent.type(field('Name'), 'Dana');
    await press('Save tenant');
    await waitFor(() => expect(sent()).toMatchObject({ chargedFrom: ['2026-12-01'] }));
    // Another day of the month has other days to choose from.
    await userEvent.selectOptions(field('Due on the'), '15th');
    expect(charged()[0]).toBe('Jan 15, 2027');
    expect(field('Charge rent from').value).toBe('2027-01-15');
  });

  it('go on from month to month once the last day of the lease has gone by', async () => {
    show();
    await date('Starts', '2024-02-10');
    const goesOn = field('Continues after the end date');
    await userEvent.click(goesOn);
    expect(goesOn.checked).toBe(false);
    await date('Ends', '2025-02-09');
    expect([goesOn.checked, goesOn.disabled]).toEqual([true, true]);
    await userEvent.click(field('Month to month'));
    expect(screen.queryByLabelText('Ends')).toBeNull();
    expect(screen.queryByLabelText('Continues after the end date')).toBeNull();
  });

  it('can be several, and get the place the keyboard is at', async () => {
    show();
    await press('Another tenant');
    const second = () => within(screen.getByRole('group', { name: 'Tenant 2' }));
    expect(document.activeElement).toBe(second().getByLabelText('Name'));
    await userEvent.type(second().getByLabelText('Name'), 'Sam');
    await userEvent.type(
      within(screen.getByRole('group', { name: 'Tenant 1' })).getByLabelText('Name'),
      'Dana',
    );
    await press('Save tenants');
    await waitFor(() => expect(sent()).toMatchObject({ name: ['Dana', 'Sam'] }));
    expect(await screen.findByText('Tenants added')).toBeTruthy();
    await press('Remove tenant 2');
    expect(screen.queryByRole('group', { name: 'Tenant 2' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Another tenant' }));
    expect(screen.getByRole('button', { name: 'Save tenant' })).toBeTruthy();
  });

  it('are sent a login only where that is possible', async () => {
    show();
    expect(screen.queryByLabelText('Email them a login')).toBeNull();
    await userEvent.type(field('Email'), 'dana@example.com');
    const login = field('Email them a login');
    expect(login.checked).toBe(false);
    await userEvent.click(login);
    mocks.save.mockResolvedValue({
      saved: true,
      leaseId: 'lease',
      emails: ['No login for Dana: Someone else signs in with this email.'],
    });
    await press('Save tenant');
    await waitFor(() => expect(sent()).toMatchObject({ login: ['on'] }));
    expect(await screen.findByText(/^No login for Dana/)).toBeTruthy();
    cleanup();
    show(false);
    await userEvent.type(field('Email'), 'dana@example.com');
    expect(screen.queryByLabelText('Email them a login')).toBeNull();
  });

  it('stay in the form when something is wrong', async () => {
    mocks.save.mockResolvedValueOnce({
      problems: { startDate: 'Kim Lee’s lease ended Nov 30, 2026.' },
    });
    mocks.save.mockResolvedValueOnce({ problems: {}, message: 'Unit not found or archived.' });
    mocks.save.mockRejectedValueOnce(new Error('offline'));
    show();
    await userEvent.type(field('Name'), 'Dana');
    await press('Save tenant');
    expect(await screen.findByText('Kim Lee’s lease ended Nov 30, 2026.')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(field('Starts')));
    await waitFor(() => screen.getByRole('button', { name: 'Save tenant' }));
    await press('Save tenant');
    expect(await screen.findByText('Unit not found or archived.')).toBeTruthy();
    await waitFor(() => screen.getByRole('button', { name: 'Save tenant' }));
    await press('Save tenant');
    expect(await screen.findByText('The tenants could not be saved. Try again.')).toBeTruthy();
    expect(field('Name').value).toBe('Dana');
    expect(mocks.done).not.toHaveBeenCalled();
    await press('Cancel');
    expect(mocks.cancel).toHaveBeenCalledOnce();
  });
});

describe('the signed lease', () => {
  const pdf = new File(['%PDF'], 'Lease 2025.pdf', { type: 'application/pdf' });
  // Looking for it by its label finds the button, as everybody else does.
  const choose = (...files: File[]) =>
    userEvent.upload(screen.getByLabelText(/^(Upload lease|Add a file)$/), files, {
      applyAccept: false,
    });

  it('goes up once the lease it belongs to is saved', async () => {
    show();
    await choose(pdf);
    expect(screen.getByText('Lease 2025.pdf')).toBeTruthy();
    await userEvent.type(field('Name'), 'Dana');
    await press('Save tenant');
    await waitFor(() => expect(mocks.done).toHaveBeenCalled());
    const [url, { body }] = mocks.send.mock.lastCall!;
    expect(url).toBe('/api/files');
    expect([body.get('targetType'), body.get('targetId'), body.get('kind')]).toEqual([
      'lease',
      'lease',
      'LEASE',
    ]);
    expect((body.get('file') as File).name).toBe('Lease 2025.pdf');
  });

  it('is asked for again when it could not go up: the tenants are saved', async () => {
    mocks.send.mockResolvedValue({ ok: false });
    show();
    await choose(pdf);
    await userEvent.type(field('Name'), 'Dana');
    await press('Save tenant');
    expect(await screen.findByText('The file could not be uploaded.')).toBeTruthy();
    expect(screen.getByText('Tenant added')).toBeTruthy();
    expect(mocks.done).toHaveBeenCalledOnce();
  });

  it('is a document or a photo that is not too large', async () => {
    show();
    await choose(new File(['x'], 'lease.zip'));
    expect(screen.getByRole('alert').textContent).toBe('Choose a PDF, a Word file or a photo.');
    const large = new File(['x'], 'lease.pdf');
    Object.defineProperty(large, 'size', { value: 26 * 1024 * 1024 });
    await choose(large);
    expect(screen.getByRole('alert').textContent).toBe('This file is larger than 25 MB.');
    await choose(pdf);
    expect(screen.queryByRole('alert')).toBeNull();
    await press('Remove Lease 2025.pdf');
    expect(screen.queryByText('Lease 2025.pdf')).toBeNull();
    expect(document.activeElement).toBe(field('Upload lease'));
  });

  it('can be a photo of every page, each of them once', async () => {
    const page = (n: number) => new File([`${n}`.repeat(n)], `Page ${n}.jpg`);
    const large = new File(['x'], 'Scan.pdf');
    Object.defineProperty(large, 'size', { value: 26 * 1024 * 1024 });
    show();
    await choose(page(1), page(2), large);
    // Whatever can be taken is, and what is left out is named.
    expect(screen.getByRole('alert').textContent).toBe('Scan.pdf is larger than 25 MB.');
    const [first] = field('Add a file').closest('div')!.querySelectorAll('li');
    expect(first.textContent).toBe('Page 1.jpg1 B');
    await choose(page(3));
    await userEvent.type(field('Name'), 'Dana');
    await press('Save tenant');
    await waitFor(() => expect(mocks.done).toHaveBeenCalled());
    const names = mocks.send.mock.calls.map(([, { body }]) => (body.get('file') as File).name);
    expect(names).toEqual(['Page 1.jpg', 'Page 2.jpg', 'Page 3.jpg']);
  });

  it('can be dropped where it goes', async () => {
    show();
    const box = field('Upload lease').closest('div')!;
    const files = { types: ['Files'], files: [pdf] };
    fireEvent.dragOver(box, { dataTransfer: files });
    fireEvent.drop(box, { dataTransfer: files });
    expect(screen.getByText('Lease 2025.pdf')).toBeTruthy();
    // Words that are dragged over it are none of its business.
    expect(fireEvent.dragOver(box, { dataTransfer: { types: ['text/plain'], files: [] } })).toBe(
      true,
    );
  });

  it('keeps what somebody typed before the page had loaded its script', async () => {
    const slow = document.createElement('div');
    document.body.append(slow);
    slow.innerHTML = renderToString(page());
    // Without React, as the browser takes it.
    field('Name').value = 'Dana Whitfield';
    field('Email').value = 'dana@example.test';
    field('Starts').value = '2025-09-01';
    field('Ends').value = '2027-08-31';
    field('Each month').value = '1900';
    let root: Root;
    await act(async () => {
      root = hydrateRoot(slow, page());
    });
    expect(charged()[0]).toBe('Jan 1, 2027');
    expect(field('Email them a login')).toBeTruthy();
    fireEvent.change(field('Due on the'), { target: { value: '5' } });
    expect(charged()[0]).toBe('Jan 5, 2027');
    await press('Save tenant');
    await waitFor(() => expect(mocks.done).toHaveBeenCalledOnce());
    expect(sent()).toMatchObject({
      name: ['Dana Whitfield'],
      startDate: ['2025-09-01'],
      endDate: ['2027-08-31'],
      monthlyRent: ['1900'],
      rentDueDay: ['5'],
      goesOn: ['on'],
    });
    await act(async () => root.unmount());
    slow.remove();
  });
});
