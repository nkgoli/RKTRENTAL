import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConditionError } from '@/lib/condition/core';

const mocks = vi.hoisted(() => ({ session: vi.fn(), add: vi.fn(), file: vi.fn() }));
vi.mock('@/lib/auth/server-session', () => ({ getSession: mocks.session }));
vi.mock('@/lib/condition/store', async (original) => ({
  ...(await original<typeof import('@/lib/condition/store')>()),
  addPhoto: mocks.add,
}));
vi.mock('@/lib/condition/pdf', () => ({ conditionFile: mocks.file }));

import { GET } from '@/app/api/condition/[id]/route';
import { POST } from '@/app/api/condition/route';

const tenant = {
  organizationId: 'org-1',
  subjectId: 'user-1',
  tenantId: 'tenant-1',
  name: 'Alex Rivera',
  role: 'TENANT',
};
const person = { organizationId: 'org-1', side: 'TENANT', id: 'tenant-1', name: 'Alex Rivera' };
const photo = new File([new Uint8Array([1, 2, 3])], 'photo.jpg', { type: 'image/jpeg' });
const send = async (fields: Record<string, string | File>) => {
  const body = new FormData();
  for (const [name, value] of Object.entries(fields)) body.set(name, value);
  const answer = await POST(
    new Request('https://rentals.example/api/condition', { method: 'POST', body }),
  );
  return [answer.status, await answer.json()];
};
const open = (id = 'report-1') =>
  GET(new Request(`https://rentals.example/api/condition/${id}`), {
    params: Promise.resolve({ id }),
  });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue(tenant);
});

describe('sending a photo of a room', () => {
  it('keeps it for whoever is signed in', async () => {
    mocks.add.mockResolvedValue('document-1');
    expect(await send({ room: 'room-1', file: photo })).toEqual([201, { id: 'document-1' }]);
    expect(mocks.add).toHaveBeenCalledWith(person, 'room-1', new Uint8Array([1, 2, 3]));
  });

  it('asks for a photo and a room', async () => {
    for (const fields of [{}, { room: 'room-1' }, { file: photo }, { room: 'room-1', file: 'x' }])
      expect(await send(fields as Record<string, string>)).toEqual([
        400,
        { error: 'Choose a photo.' },
      ]);
    const large = new File([new Uint8Array(25 * 1024 * 1024 + 1)], 'large.jpg');
    expect(await send({ room: 'room-1', file: large })).toEqual([
      400,
      { error: 'A photo can have up to 25 MB.' },
    ]);
    expect(mocks.add).not.toHaveBeenCalled();
  });

  it('says why it was refused, and nothing about a fault of its own', async () => {
    mocks.add.mockRejectedValueOnce(new ConditionError('Choose a JPG or PNG photo.'));
    expect(await send({ room: 'room-1', file: photo })).toEqual([
      409,
      { error: 'Choose a JPG or PNG photo.' },
    ]);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.add.mockRejectedValueOnce(new Error('disk is full at /srv/files'));
    expect(await send({ room: 'room-1', file: photo })).toEqual([
      500,
      { error: 'The photo could not be saved.' },
    ]);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});

describe('the report as a file', () => {
  it('opens in the browser and is kept by nobody in between', async () => {
    mocks.file.mockResolvedValue({
      name: 'Maple Court 4B move-in condition.pdf',
      body: new TextEncoder().encode('%PDF-1.7'),
    });
    const answer = await open();
    expect(answer.status).toBe(200);
    expect(await answer.text()).toBe('%PDF-1.7');
    expect(answer.headers.get('content-type')).toBe('application/pdf');
    expect(answer.headers.get('content-disposition')).toContain('inline');
    expect(answer.headers.get('content-disposition')).toContain(
      'Maple%20Court%204B%20move-in%20condition.pdf',
    );
    expect(answer.headers.get('cache-control')).toMatch(/private|no-store/);
    expect(mocks.file).toHaveBeenCalledWith(person, 'report-1');
  });

  it('is not there for anybody else', async () => {
    mocks.file.mockResolvedValue(null);
    const answer = await open('of-another');
    expect([answer.status, await answer.json()]).toEqual([
      404,
      { error: 'This report could not be found.' },
    ]);
  });
});

it('asks everybody else to sign in', async () => {
  for (const [session, status] of [
    [null, 401],
    [{ ...tenant, role: 'OWNER', tenantId: undefined }, 403],
    // A login that is nobody's any more.
    [{ ...tenant, tenantId: undefined }, 403],
  ] as const) {
    mocks.session.mockResolvedValue(session);
    expect(await send({ room: 'room-1', file: photo })).toEqual([
      status,
      { error: 'Sign in again.' },
    ]);
    expect((await open()).status).toBe(status);
  }
  expect(mocks.add).not.toHaveBeenCalled();
  expect(mocks.file).not.toHaveBeenCalled();
});
