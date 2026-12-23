// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
vi.mock('@/components/upload', () => ({
  FileUploader: () => <input type="file" name="photo" aria-label="Request photo" />,
}));
import { MaintenanceIssueForm } from '@/components/maintenance/MaintenanceIssueForm';
import { localToday } from '@/lib/local-day';
afterEach(cleanup);
it('retains all editable values and focuses feedback after a rejected save', async () => {
  const action = vi.fn(async () => ({ error: 'Title is required' }));
  render(
    <MaintenanceIssueForm
      action={action}
      returnTo="/maintenance?status=NEW"
      request={{
        title: 'Original',
        description: 'Original description',
        priority: 'NORMAL',
        location: 'Property / 4B',
      }}
    />,
  );
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: '   ' } });
  fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Retained draft' } });
  fireEvent.change(screen.getByLabelText('Priority'), { target: { value: 'HIGH' } });
  fireEvent.submit(screen.getByRole('form'));
  await waitFor(() => expect(screen.getByRole('alert')).toBe(document.activeElement));
  expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('   ');
  expect((screen.getByLabelText('Description') as HTMLTextAreaElement).value).toBe(
    'Retained draft',
  );
  expect((screen.getByLabelText('Priority') as HTMLSelectElement).value).toBe('HIGH');
  expect(screen.getByRole('link', { name: 'Cancel' }).getAttribute('href')).toBe(
    '/maintenance?status=NEW',
  );
  expect(action).toHaveBeenCalledTimes(1);
});

const properties = [
  {
    id: 'maple',
    name: 'Maple Court',
    units: [
      {
        id: 'u4b',
        number: '4B',
        tenants: [
          { id: 'alex', name: 'Alex Rivera' },
          { id: 'sam', name: 'Sam Rivera' },
        ],
      },
      { id: 'u2a', number: '2A', tenants: [] },
    ],
  },
  {
    id: 'elm',
    name: '18 Elm Street',
    units: [{ id: 'home', number: 'Home', tenants: [{ id: 'kim', name: 'Kim Park' }] }],
  },
];
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const choose = (label: string, value: string) =>
  fireEvent.change(field(label), { target: { value } });
const names = () =>
  within(field('Reported by'))
    .getAllByRole('option')
    .map((o) => o.textContent);

it('chooses the unit from the selected property and starts with none chosen', () => {
  render(<MaintenanceIssueForm returnTo="/maintenance" properties={properties} />);
  const unit = screen.getByLabelText('Unit') as HTMLSelectElement;
  expect(unit.disabled).toBe(true);
  expect(screen.getByRole('option', { name: 'Choose a property first' })).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Property'), { target: { value: 'elm' } });
  const elmUnit = screen.getByLabelText('Unit') as HTMLSelectElement;
  expect(elmUnit.disabled).toBe(false);
  expect(elmUnit.value).toBe('home');
  expect(screen.queryByRole('option', { name: '4B' })).toBeNull();
  expect(screen.getByText('Photos · none added')).toBeTruthy();
});

it('asks who in the chosen unit reported it, and starts with the manager and today', () => {
  render(<MaintenanceIssueForm returnTo="/maintenance" properties={properties} />);
  expect(field('Reported by').disabled).toBe(true);
  expect(field('Date reported').value).toBe(localToday());
  expect(field('Date reported').max).toBe(localToday());
  choose('Property', 'maple');
  choose('Unit', 'u4b');
  expect(names()).toEqual(['Manager', 'Alex Rivera', 'Sam Rivera']);
  expect(field('Reported by').value).toBe('');
  choose('Reported by', 'sam');
  // Nobody lives in the next one.
  choose('Unit', 'u2a');
  expect(field('Reported by').disabled).toBe(true);
  expect(names()).toEqual(['Manager']);
  choose('Property', 'elm');
  expect(names()).toEqual(['Manager', 'Kim Park']);
  expect(field('Reported by').value).toBe('');
});

it('saves the tenant it was opened for with the day they called, and leads back to them', async () => {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      message: 'Repair request created.',
      requestId: 'r1',
      requestHref: '/tenants/alex#request-r1',
    }),
  });
  vi.stubGlobal('fetch', fetchMock);
  render(
    <MaintenanceIssueForm
      returnTo="/tenants/alex"
      properties={properties}
      selectedUnitId="u4b"
      reportedBy="alex"
    />,
  );
  expect(field('Reported by').value).toBe('alex');
  choose('Title', 'Leak');
  choose('Date reported', '2026-12-01');
  fireEvent.submit(screen.getByRole('form'));
  const back = await screen.findByRole('link', { name: 'Back to tenant' });
  expect(back.getAttribute('href')).toBe('/tenants/alex#request-r1');
  const created = fetchMock.mock.calls[0][1].body as FormData;
  expect(created.get('tenantId')).toBe('alex');
  expect(created.get('reportedOn')).toBe('2026-12-01');
  vi.unstubAllGlobals();
});

it('preselects the scoped unit and assigns the optional vendor after creating', async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        message: 'Repair request created.',
        requestId: 'r1',
        requestHref: '/maintenance#request-r1',
      }),
    })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ message: 'Vendor assigned.' }) });
  vi.stubGlobal('fetch', fetchMock);
  render(
    <MaintenanceIssueForm
      returnTo="/maintenance"
      properties={properties}
      vendors={[{ id: 'v1', name: 'Keyline Services' }]}
      selectedUnitId="u2a"
    />,
  );
  expect((screen.getByLabelText('Property') as HTMLSelectElement).value).toBe('maple');
  expect((screen.getByLabelText('Unit') as HTMLSelectElement).value).toBe('u2a');
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Leak' } });
  fireEvent.change(screen.getByLabelText('Vendor (optional)'), { target: { value: 'v1' } });
  fireEvent.submit(screen.getByRole('form'));
  await screen.findByText(/Repair request created\. Vendor assigned\./);
  const created = fetchMock.mock.calls[0][1].body as FormData;
  expect(created.get('unitId')).toBe('u2a');
  expect(created.get('vendorId')).toBeNull();
  const assigned = fetchMock.mock.calls[1][1].body as FormData;
  expect(Object.fromEntries([...assigned.entries()])).toEqual({
    operation: 'assign',
    requestId: 'r1',
    vendorId: 'v1',
  });
  vi.unstubAllGlobals();
});
