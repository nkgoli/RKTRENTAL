import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ session: vi.fn(), preview: vi.fn() }));
vi.mock('@/lib/auth/server-session', () => ({ getSession: mocks.session }));
vi.mock('@/lib/deposits/send', () => ({ previewLetter: mocks.preview }));

import { GET } from '@/app/api/deposits/[id]/route';

const manager = {
  organizationId: 'org-1',
  subjectId: 'user-1',
  name: 'Jordan Mills',
  role: 'MANAGER',
};
const open = (id = 'lease-1') =>
  GET(new Request(`https://rentals.example/api/deposits/${id}`), {
    params: Promise.resolve({ id }),
  });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue(manager);
});

it('opens the letter in the browser, and nobody in between keeps it', async () => {
  mocks.preview.mockResolvedValue({
    name: 'Deposit statement 2027-01-04.pdf',
    body: new TextEncoder().encode('%PDF-1.7'),
  });
  const answer = await open();
  expect([answer.status, await answer.text()]).toEqual([200, '%PDF-1.7']);
  expect(answer.headers.get('content-type')).toBe('application/pdf');
  expect(answer.headers.get('content-disposition')).toMatch(/^inline.*2027-01-04\.pdf/);
  expect(answer.headers.get('cache-control')).toMatch(/private|no-store/);
  const person = { organizationId: 'org-1', side: 'LANDLORD', id: 'user-1', name: 'Jordan Mills' };
  expect(mocks.preview).toHaveBeenCalledWith(person, 'lease-1');
});

it('is there for no lease of anybody else, and not once it was sent', async () => {
  mocks.preview.mockResolvedValue(null);
  const answer = await open('of-another');
  expect([answer.status, await answer.json()]).toEqual([
    404,
    { error: 'This statement could not be found.' },
  ]);
});

it('is the landlord’s own until it is sent', async () => {
  for (const [session, status] of [
    [null, 401],
    [{ ...manager, role: 'OWNER' }, 403],
    [{ ...manager, role: 'TENANT', tenantId: 'tenant-1' }, 403],
  ] as const) {
    mocks.session.mockResolvedValue(session);
    const answer = await open();
    expect([answer.status, await answer.json()]).toEqual([status, { error: 'Sign in again.' }]);
  }
  expect(mocks.preview).not.toHaveBeenCalled();
});
