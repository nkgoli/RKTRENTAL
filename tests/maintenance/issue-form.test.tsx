// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/local-day', () => ({ localToday: () => '2026-12-28' }));

import { MaintenanceIssueForm } from '@/components/maintenance/MaintenanceIssueForm';
import { ToastProvider } from '@/components/ui';
import type { RepairBuilding } from '@/lib/maintenance/where';

const buildings: RepairBuilding[] = [
  {
    ...{ id: 'elm', name: '18 Elm Street', whole: false },
    homes: [{ id: 'home', name: '18 Elm Street', tenants: [{ id: 'kim', name: 'Kim Park' }] }],
  },
  {
    ...{ id: 'maple', name: 'Maple Court', whole: true },
    homes: [
      { id: 'u2a', name: 'Maple Court · Unit 2A', tenants: [] },
      {
        ...{ id: 'u4b', name: 'Maple Court · Unit 4B' },
        tenants: [
          { id: 'alex', name: 'Alex Rivera' },
          { id: 'sam', name: 'Sam Rivera' },
        ],
      },
    ],
  },
];
const keyline = {
  ...{ id: 'v1', name: 'Keyline Services', trade: 'Locks' },
  ...{ phone: '(512) 555-0142', email: null },
};
type Props = Parameters<typeof MaintenanceIssueForm>[0];
const page = (over: Partial<Props> = {}) => (
  <ToastProvider>
    <MaintenanceIssueForm
      buildings={buildings}
      vendors={[keyline]}
      startsAt=""
      returnTo="/maintenance?status=NEW"
      {...over}
    />
  </ToastProvider>
);
const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const fill = (values: Record<string, string>) => {
  for (const [label, value] of Object.entries(values))
    fireEvent.change(field(label), { target: { value } });
};
const names = () =>
  within(field('Reported by'))
    .getAllByRole('option')
    .map(({ textContent }) => textContent);
const send = () => fireEvent.submit(screen.getByRole('form', { name: 'New repair' }));

const fetchMock = vi.fn();
const answer = (body: unknown) =>
  fetchMock.mockResolvedValueOnce({ ok: true, json: async () => body });
/** What was sent, without what nobody filled in. */
const sent = (index = 0) => fetchMock.mock.calls[index][1].body as FormData;
beforeEach(() => vi.stubGlobal('fetch', fetchMock));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

describe('the form for a new repair', () => {
  it('starts with no home chosen, the manager and today', () => {
    render(page());
    expect(field('Location').value).toBe('');
    expect(field('Location').required).toBe(true);
    expect(names()).toEqual(['Manager']);
    expect([field('Date reported').value, field('Date reported').max]).toEqual([
      ...['2026-12-28', '2026-12-28'],
    ]);
    expect(field('Priority').value).toBe('NORMAL');
    expect(screen.getByText('Photos · none added')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Cancel' }).getAttribute('href')).toBe(
      '/maintenance?status=NEW',
    );
  });

  it('asks who told of it: whoever lives there, a neighbor or the manager', () => {
    render(page());
    fill({ Location: 'unit:u4b' });
    expect(names()).toEqual(['Manager', 'Alex Rivera', 'Sam Rivera']);
    fill({ 'Reported by': 'sam' });
    // They can have told of the hall, too.
    fill({ Location: 'property:maple' });
    expect(field('Reported by').value).toBe('sam');
    fill({ Location: 'unit:home' });
    expect(names()).toEqual(['Manager', 'Kim Park']);
    expect(field('Reported by').value).toBe('');
    fill({ Location: 'unit:u2a' });
    expect(names()).toEqual(['Manager', 'Alex Rivera', 'Sam Rivera']);
  });

  it('saves everything in one go, for the tenant it was opened for, and leads back', async () => {
    answer({
      ...{ message: 'Repair recorded.', requestId: 'r1' },
      requestHref: '/tenants/alex#request-r1',
    });
    render(page({ returnTo: '/tenants/alex', startsAt: 'unit:u4b', reportedBy: 'alex' }));
    expect(field('Reported by').value).toBe('alex');
    fill({ Title: 'Leak', 'Date reported': '2026-12-01', Vendor: 'keyline services' });
    // How to reach them stands right there.
    expect(screen.getByRole('link', { name: '(512) 555-0142' })).toBeTruthy();
    send();
    const back = await screen.findByRole('link', { name: 'Back to tenant' });
    expect(back.getAttribute('href')).toBe('/tenants/alex#request-r1');
    await waitFor(() => expect(document.activeElement).toBe(back.parentElement));
    expect(back.parentElement!.textContent).toBe('Repair recorded. Back to tenant');
    // It can't be sent a second time.
    expect(screen.queryByRole('button', { name: 'Save repair' })).toBeNull();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][0]).toBe('/maintenance/form');
    const { photo, ...values } = Object.fromEntries(sent());
    expect((photo as File).size).toBe(0);
    expect(values).toEqual({
      ...{ place: 'unit:u4b', tenantId: 'alex', reportedOn: '2026-12-01', title: 'Leak' },
      ...{ description: '', priority: 'NORMAL', vendor: 'keyline services' },
      returnTo: '/tenants/alex',
    });
  });

  it('keeps everything and goes to the field that is wrong', async () => {
    answer({ error: 'Enter a title.', field: 'title' });
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    render(page({ startsAt: 'unit:u4b' }));
    const typed = {
      ...{ Title: '   ', Description: 'Drips', Priority: 'HIGH', Vendor: 'Al' },
      ...{ 'Reported by': 'sam', 'Date reported': '2026-12-20' },
    };
    const kept = () => Object.keys(typed).map((label) => field(label).value);
    fill(typed);
    send();
    await waitFor(() => expect(document.activeElement).toBe(field('Title')));
    expect(field('Title').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('alert').textContent).toBe('Enter a title.');
    expect(kept()).toEqual(Object.values(typed));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Save repair' })).toBeTruthy());
    send();
    const FAILED = 'The repair could not be saved. Your changes are still here. Try again.';
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(FAILED));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('alert')));
    expect(kept()).toEqual(Object.values(typed));
  });

  it('takes a photo along that is one', async () => {
    render(page({ startsAt: 'unit:u4b' }));
    const choose = (...files: File[]) =>
      fireEvent.change(field('Repair photo'), { target: { files } });
    choose(new File(['x'], 'plan.pdf', { type: 'application/pdf' }));
    expect(screen.getByRole('alert').textContent).toBe(
      'Choose a JPG, PNG or HEIC photo up to 25 MB.',
    );
    choose(new File(['x'], 'sink.png', { type: 'image/png' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Photos · sink.png')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(screen.getByText('Photos · none added')).toBeTruthy();
  });

  it('keeps what somebody has typed before the page has loaded its script', () => {
    /** The page as the server sent it, with something typed into it, and then with its script. */
    const early = (typed: Record<string, string>, over: Partial<Props> = {}) => {
      const box = document.body.appendChild(document.createElement('div'));
      box.innerHTML = renderToString(page(over));
      for (const [name, value] of Object.entries(typed)) {
        const one = box.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
        // Not even the day: the server doesn't know which one it is where they are.
        expect(one.value).toBe('');
        one.value = value;
      }
      render(page(over), { container: box, hydrate: true });
    };
    const shown = () =>
      ['Location', 'Date reported', 'Vendor', 'Title'].map((label) => field(label).value);
    early({ place: 'unit:u4b', reportedOn: '2026-12-20', vendor: 'Al', title: 'Leak' });
    expect(shown()).toEqual(['unit:u4b', '2026-12-20', 'Al', 'Leak']);
    fill({ 'Reported by': 'sam' });
    expect(shown()).toEqual(['unit:u4b', '2026-12-20', 'Al', 'Leak']);
    cleanup();
    early({});
    expect(shown()).toEqual(['', '2026-12-28', '', '']);
    cleanup();
    // The tenant it was opened for is known, also while nobody knows where it is.
    early({ title: 'Leak' }, { reportedBy: 'alex' });
    expect(field('Reported by').value).toBe('');
    fill({ Location: 'unit:u4b' });
    expect(field('Reported by').value).toBe('alex');
  });
});
