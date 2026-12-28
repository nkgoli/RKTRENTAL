import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  area: vi.fn(),
  save: vi.fn(),
  merge: vi.fn(),
  erase: vi.fn(),
  revalidate: vi.fn(),
}));
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidate }));
vi.mock('@/lib/auth/access', () => ({ requireArea: mocks.area }));
vi.mock('@/lib/maintenance/vendors', async (original) => ({
  ...(await original<typeof import('@/lib/maintenance/vendors')>()),
  saveVendor: mocks.save,
  mergeVendor: mocks.merge,
  deleteVendor: mocks.erase,
}));

import {
  deleteVendorAction,
  mergeVendorAction,
  saveVendorAction,
} from '@/app/(manager)/maintenance/vendors/actions';

const typed = (fields: Record<string, string>) => {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return form;
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.area.mockResolvedValue({ organizationId: 'org' });
});

it('asks whether somebody may work on repairs before anything else', async () => {
  mocks.area.mockRejectedValue(new Error('not theirs'));
  for (const run of [
    () => saveVendorAction(null, typed({ name: 'Al' })),
    () => mergeVendorAction('al', typed({ into: 'bo' })),
    () => deleteVendorAction('al'),
  ])
    await expect(run()).rejects.toMatchObject({ message: 'not theirs' });
  expect(mocks.area.mock.calls).toEqual(Array(3).fill(['REPAIRS']));
  for (const one of [mocks.save, mocks.merge, mocks.erase]) expect(one).not.toHaveBeenCalled();
});

it('saves what was typed about a vendor, once all of it can be', async () => {
  expect(await saveVendorAction(null, typed({ name: ' ', phone: '12' }))).toEqual({
    problems: { name: 'Enter a name.', phone: expect.any(String) },
  });
  expect(mocks.save).not.toHaveBeenCalled();
  const input = { name: 'Al & Sons', trade: 'Pipes', phone: null, email: null };
  mocks.save.mockResolvedValue({ saved: true });
  for (const id of [null, 'al'])
    expect(await saveVendorAction(id, typed({ name: ' Al  & Sons', trade: 'Pipes' }))).toEqual({
      saved: true,
    });
  expect(mocks.save.mock.calls).toEqual([
    ['org', null, input],
    ['org', 'al', input],
  ]);
  // The lists of repairs name them.
  expect(mocks.revalidate.mock.calls).toEqual(Array(2).fill(['/maintenance', 'layout']));
  const refused = { problems: { name: 'Al & Sons is on the list already.' } };
  mocks.save.mockResolvedValue(refused);
  expect(await saveVendorAction(null, typed({ name: 'Al & Sons' }))).toEqual(refused);
});

it('makes one of two, and takes one off', async () => {
  mocks.merge.mockResolvedValue({ saved: true });
  expect(await mergeVendorAction('al', typed({ into: 'bo' }))).toEqual({ saved: true });
  await mergeVendorAction('al', typed({}));
  expect(mocks.merge.mock.calls).toEqual([
    ['org', 'al', 'bo'],
    ['org', 'al', ''],
  ]);
  mocks.erase.mockResolvedValue({ message: 'This vendor was removed.' });
  expect(await deleteVendorAction('al')).toEqual({ message: 'This vendor was removed.' });
  expect(mocks.erase).toHaveBeenCalledExactlyOnceWith('org', 'al');
  expect(mocks.revalidate).toHaveBeenCalledTimes(3);
});
