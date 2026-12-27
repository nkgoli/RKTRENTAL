import { mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createFileAccess, type TargetLookup } from '../../src/lib/storage/access';
import { LocalStorageAdapter } from '../../src/lib/storage/local';
import { FileService } from '../../src/lib/storage/service';
import { JPG, PDF, memoryRepo } from './helpers';

const lookup: TargetLookup = {
  async leaseExists({ leaseId, organizationId, tenantId }) {
    return (
      leaseId === 'lease-1' && organizationId === 'org-1' && (!tenantId || tenantId === 'tenant-1')
    );
  },
  async signedFileExists() {
    return false;
  },
  async propertyExists({ propertyId, organizationId }) {
    return propertyId === 'prop-1' && organizationId === 'org-1';
  },
  async unitExists({ unitId, organizationId }) {
    return unitId === 'unit-1' && organizationId === 'org-1';
  },
  async expenseExists({ expenseId, organizationId }) {
    return expenseId === 'expense-1' && organizationId === 'org-1';
  },
  async conditionExists({ entryId, organizationId, tenantId }) {
    if (entryId !== 'entry-1' || organizationId !== 'org-1') return false;
    return tenantId === undefined || tenantId === 'tenant-1';
  },
  async deductionExists({ deductionId, organizationId, tenantId }) {
    if (deductionId !== 'paint-1' || organizationId !== 'org-1') return false;
    return tenantId === undefined || tenantId === 'tenant-1';
  },
  async messageExists({ messageId, organizationId, tenantId }) {
    if (messageId !== 'message-1' || organizationId !== 'org-1') return false;
    return tenantId === undefined || tenantId === 'tenant-1';
  },
  async ruleExists({ ruleId, organizationId, tenantId }) {
    if (ruleId !== 'rule-1' || organizationId !== 'org-1') return false;
    return tenantId === undefined || tenantId === 'tenant-1';
  },
};
const session = {
  subjectId: 'u1',
  organizationId: 'org-1',
  email: 'm@example.com',
  name: 'Manager',
  role: 'MANAGER' as const,
  issuedAt: 1,
  expiresAt: 9999999999,
};
vi.mock('@/lib/auth/server-session', () => ({ getSession: async () => session }));
vi.mock('../../src/lib/storage/service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/lib/storage/service')>();
  return {
    ...actual,
    createPrismaFileService: async () =>
      (globalThis as unknown as { __fileService: FileService }).__fileService,
  };
});

let POST: typeof import('../../src/app/api/files/route').POST;
let GET: typeof import('../../src/app/api/files/route').GET;
let previewGET: typeof import('../../src/app/api/files/[id]/preview/route').GET;
let downloadGET: typeof import('../../src/app/api/files/[id]/download/route').GET;
let PATCH: typeof import('../../src/app/api/files/[id]/route').PATCH;

beforeAll(async () => {
  const dir = await mkdtemp(path.join(process.cwd(), 'tests/storage/.tmp-api-'));
  (globalThis as unknown as { __fileService: FileService }).__fileService = new FileService(
    new LocalStorageAdapter(dir),
    memoryRepo(),
    createFileAccess(lookup),
  );
  ({ POST, GET } = await import('../../src/app/api/files/route'));
  previewGET = (await import('../../src/app/api/files/[id]/preview/route')).GET;
  downloadGET = (await import('../../src/app/api/files/[id]/download/route')).GET;
  ({ PATCH } = await import('../../src/app/api/files/[id]/route'));
});

describe('files API (route handlers, in-memory repo + local storage)', () => {
  it('uploads via POST, lists, previews and downloads — the curl-equivalent flow', async () => {
    const form = new FormData();
    form.set('targetType', 'lease');
    form.set('targetId', 'lease-1');
    form.set('kind', 'LEASE');
    form.set('file', new File([Buffer.from(PDF)], 'lease.pdf', { type: 'application/pdf' }));
    const created = await POST(
      new Request('http://test/api/files', { method: 'POST', body: form }),
    );
    expect(created.status).toBe(201);
    const { file } = (await created.json()) as { file: { id: string; name: string } };
    expect(file.name).toBe('lease.pdf');
    console.log(
      `API example: POST /api/files -> 201 id=${file.id}; GET list/preview/download below`,
    );

    const list = await GET(new Request('http://test/api/files?targetType=lease&targetId=lease-1'));
    expect(list.status).toBe(200);
    expect(((await list.json()) as { files: unknown[] }).files).toHaveLength(1);

    const preview = await previewGET(new Request('http://test/preview'), {
      params: Promise.resolve({ id: file.id }),
    });
    expect(preview.status).toBe(200);
    expect(preview.headers.get('content-disposition')).toContain('inline');
    expect(Buffer.from(await preview.arrayBuffer()).equals(Buffer.from(PDF))).toBe(true);

    const download = await downloadGET(new Request('http://test/download'), {
      params: Promise.resolve({ id: file.id }),
    });
    expect(download.headers.get('content-disposition')).toContain('attachment');
    expect(Buffer.from(await download.arrayBuffer()).equals(Buffer.from(PDF))).toBe(true);
  });
  it('changes what a file is, and says which field is wrong', async () => {
    const form = new FormData();
    for (const [name, value] of Object.entries({ targetType: 'unit', targetId: 'unit-1' }))
      form.set(name, value);
    form.set('file', new File([Buffer.from(JPG)], 'IMG_1.jpg', { type: 'image/jpeg' }));
    const created = await POST(
      new Request('http://test/api/files', { method: 'POST', body: form }),
    );
    const { file } = (await created.json()) as { file: { id: string } };
    const change = async (body: unknown, id = file.id) => {
      const answer = await PATCH(
        new Request('http://test/api/files/x', { method: 'PATCH', body: JSON.stringify(body) }),
        { params: Promise.resolve({ id }) },
      );
      return [answer.status, await answer.json()];
    };
    expect(await change({ kind: 'PHOTO', caption: '  The   door ', name: 'Door' })).toEqual([
      200,
      {
        file: expect.objectContaining({
          ...{ id: file.id, unitId: 'unit-1', leaseId: null, mimeType: 'image/jpeg' },
          ...{ kind: 'PHOTO', caption: 'The door', name: 'Door.jpg', leftOut: false },
        }),
      },
    ]);
    // Without words it has no caption, and of a paper nobody asks for one.
    const caption = (value: unknown) => ({ file: expect.objectContaining({ caption: value }) });
    expect(await change({ caption: ' ' })).toEqual([200, caption(null)]);
    expect(await change({ caption: 'Door', kind: 'OTHER' })).toEqual([200, caption(null)]);
    expect(await change({ caption: 'x'.repeat(201), kind: 'PHOTO' })).toEqual([
      400,
      { error: 'Use 200 characters or fewer.', code: 'VALIDATION', field: 'caption' },
    ]);
    expect(await change({ targetType: 'lease', targetId: 'lease-9' })).toEqual([
      403,
      { error: 'Choose another place.', code: 'FORBIDDEN', field: 'target' },
    ]);
    expect(await change({ targetType: 'lease', targetId: 'lease-1' })).toEqual([
      200,
      { file: expect.objectContaining({ leaseId: 'lease-1', unitId: null, propertyId: null }) },
    ]);
    expect(await change({ name: 'Door' }, 'doc-none')).toEqual([
      404,
      { error: 'File not found', code: 'NOT_FOUND' },
    ]);
  });
  it('rejects a disallowed type through the API with 400', async () => {
    const form = new FormData();
    form.set('targetType', 'lease');
    form.set('targetId', 'lease-1');
    form.set(
      'file',
      new File([Buffer.from(JPG)], 'payload.exe', { type: 'application/octet-stream' }),
    );
    const res = await POST(new Request('http://test/api/files', { method: 'POST', body: form }));
    expect(res.status).toBe(400);
  });
});
