import { vi } from 'vitest';
import type { StorageAdapter } from '@/lib/storage/types';

/** Import this before anything of the app: it puts the app on the frame in ./frame. */
vi.mock('@/lib/db/client', async () => ({ db: (await import('./frame')).db }));
vi.mock('next/headers', async () => {
  const { cookies, headers } = (await import('./frame')).request;
  return { cookies, headers };
});
vi.mock('next/cache', () => ({
  revalidatePath: () => {},
  revalidateTag: () => {},
  refresh: () => {},
}));
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: (await import('./frame')).request.after,
}));

/** Files are in a folder, and browsers can upload straight to it, as they do to S3. */
vi.mock('@/lib/storage/config', async (original) => {
  const { createStorageAdapter } = await original<typeof import('@/lib/storage/config')>();
  let folder: StorageAdapter;
  const open = (): StorageAdapter => {
    const local = createStorageAdapter();
    return {
      driver: 's3',
      put: (key, body, type) => local.put(key, body, type),
      delete: (key) => local.delete(key),
      get: async (key) => {
        const found = await local.get(key);
        return found && { ...found, contentType: `${key}`.endsWith('.pdf') ? PDF : 'image/jpeg' };
      },
      getSignedUrl: async (key, { method }) =>
        method === 'PUT' ? `https://storage.example/${key}` : null,
    };
  };
  return { createStorageAdapter, getStorage: () => (folder ??= open()) };
});
const PDF = 'application/pdf';

vi.stubEnv('ROCKETRENTAL_AUTH_SECRET', 'disposable-test-only-session-signing-secret');
vi.stubEnv('ROCKETRENTAL_SANDBOX', 'true');
vi.stubEnv('STORAGE_DRIVER', 'local');
