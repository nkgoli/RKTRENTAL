import sharp from 'sharp';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ session: vi.fn(), save: vi.fn(), file: vi.fn() }));
vi.mock('@/lib/auth/server-session', () => ({ getSession: mocks.session }));
vi.mock('@/lib/company/store', () => ({ saveCompany: mocks.save, logoFile: mocks.file }));
import { POST } from '@/app/api/company/route';
import { GET } from '@/app/logo/[file]/route';
import { AREAS } from '@/lib/auth/areas';
import { company } from '../support/company';
import { helper, manager } from '../support/team';

const picture = () =>
  sharp({ create: { width: 60, height: 20, channels: 3, background: '#0f7a5f' } })
    .png()
    .toBuffer();
const post = async (typed: Record<string, string | File>) => {
  const body = new FormData();
  for (const [name, value] of Object.entries(typed)) body.set(name, value);
  const answer = await POST(new Request('https://a.example/api/company', { method: 'POST', body }));
  expect(answer.headers.get('cache-control')).toBe('private, no-store');
  return { status: answer.status, ...(await answer.json()) };
};
const jordan = { ...manager('org'), subjectId: 'jordan' };
const none = { name: 'Harbor Homes', address: null, phone: null, email: null };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue(jordan);
  mocks.save.mockResolvedValue(company());
});

describe('POST /api/company', () => {
  it('is for managers', async () => {
    mocks.session.mockResolvedValue(null);
    expect(await post({ name: 'Harbor Homes' })).toEqual({
      ...{ status: 401, problems: {}, message: 'Sign in again.' },
    });
    for (const who of [helper('org', ...AREAS), { ...jordan, role: 'TENANT' }]) {
      mocks.session.mockResolvedValue(who);
      expect(await post({ name: 'Harbor Homes' })).toEqual({
        ...{ status: 403, problems: {}, message: 'You can’t change the company.' },
      });
    }
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('keeps the logo unless there is another one or it is to go', async () => {
    const logo = () => mocks.save.mock.lastCall![2];
    expect(await post({ name: 'Harbor Homes' })).toEqual({
      ...{ status: 200, saved: true, company: company() },
    });
    expect(mocks.save).toHaveBeenLastCalledWith(jordan, none, undefined);
    await post({ name: 'Harbor Homes', remove: '1' });
    expect(logo()).toBeNull();
    // A browser sends an empty file for a field that nothing was chosen in.
    await post({ name: 'Harbor Homes', logo: new File([], '') });
    expect(logo()).toBeUndefined();
    await post({
      name: 'Harbor Homes',
      logo: new File([new Uint8Array(await picture())], 'a.png'),
    });
    expect(logo()).toMatchObject({ width: 60, height: 20 });
  });

  it('says all that is wrong at once, and keeps nothing of it', async () => {
    const letter = new File(['a letter'], 'letter.png');
    expect(await post({ phone: '12', logo: letter })).toEqual({
      status: 400,
      message: '',
      problems: {
        phone: 'Enter a valid phone number.',
        logo: 'This picture can’t be read. Choose another one.',
      },
    });
    const huge = new File([new Uint8Array(25 * 1024 * 1024 + 1)], 'huge.png');
    expect((await post({ logo: huge })).problems).toEqual({ logo: 'A logo can have up to 25 MB.' });
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('can be tried again after something went wrong', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.save.mockRejectedValue(new Error('offline'));
    expect(await post({ name: 'Harbor Homes' })).toEqual({
      ...{ status: 500, problems: {}, message: 'The company could not be saved. Try again.' },
    });
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});

describe('GET /logo/:file', () => {
  const get = (file: string) =>
    GET(new Request('https://a.example'), { params: Promise.resolve({ file }) });

  it('is a picture for everybody', async () => {
    mocks.file.mockResolvedValue(new Uint8Array([1, 2, 3]));
    const answer = await get('ckabc123.png');
    expect(mocks.file).toHaveBeenCalledWith('ckabc123');
    expect(answer.status).toBe(200);
    expect(Object.fromEntries(answer.headers)).toEqual({
      ...{ 'content-type': 'image/png', 'content-length': '3' },
      ...{ 'cache-control': 'public, max-age=86400', 'x-content-type-options': 'nosniff' },
    });
    expect(new Uint8Array(await answer.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect(mocks.session).not.toHaveBeenCalled();
  });

  it('is nothing under any other address', async () => {
    mocks.file.mockResolvedValue(null);
    expect((await get('ckgone.png')).status).toBe(404);
    mocks.file.mockClear();
    for (const file of ['ckabc123', 'ckabc123.svg', '../secret.png', '.png', 'a/b.png'])
      expect((await get(file)).status).toBe(404);
    expect(mocks.file).not.toHaveBeenCalled();
  });
});
