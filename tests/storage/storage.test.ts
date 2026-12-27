import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AREAS, type Area } from '../../src/lib/auth/areas';
import { createFileAccess, type TargetLookup } from '../../src/lib/storage/access';
import { createStorageAdapter } from '../../src/lib/storage/config';
import { LocalStorageAdapter } from '../../src/lib/storage/local';
import { S3StorageAdapter } from '../../src/lib/storage/s3';
import { FileService } from '../../src/lib/storage/service';
import {
  MAX_FILE_BYTES,
  type FileActor,
  type FileTarget,
  type StoredDocument,
} from '../../src/lib/storage/types';
import { validateUpload, validateUploadMeta } from '../../src/lib/storage/validation';
import { DOCX, HEIC, JPG, PDF, PNG, memoryRepo } from './helpers';

const manager: FileActor = { subjectId: 'u1', organizationId: 'org-1', role: 'MANAGER' };
const tenant: FileActor = {
  subjectId: 'u2',
  organizationId: 'org-1',
  role: 'TENANT',
  tenantId: 'tenant-1',
};
const otherOrgManager: FileActor = { subjectId: 'u3', organizationId: 'org-2', role: 'MANAGER' };

const lookup: TargetLookup = {
  async leaseExists({ leaseId, organizationId, tenantId }) {
    if (leaseId !== 'lease-1' || organizationId !== 'org-1') return false;
    return tenantId === undefined || tenantId === 'tenant-1';
  },
  async signedFileExists({ documentId, organizationId, tenantId }) {
    return documentId === 'signed-1' && organizationId === 'org-1' && tenantId === 'tenant-left';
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
const access = createFileAccess(lookup);
const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});
async function service(repo = memoryRepo()) {
  const dir = await mkdtemp(path.join(process.cwd(), 'tests/storage/.tmp-storage-'));
  dirs.push(dir);
  return new FileService(new LocalStorageAdapter(dir), repo, access);
}

describe('type and size limits', () => {
  it('accepts allowed types and rejects others / oversize / mismatches', () => {
    for (const [name, mime, body] of [
      ['lease.pdf', 'application/pdf', PDF],
      ['photo.jpg', 'image/jpeg', JPG],
      ['photo.png', 'image/png', PNG],
      [
        'scan.docx',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        DOCX,
      ],
      ['img.heic', 'image/heic', HEIC],
    ] as const)
      expect(
        validateUpload({ fileName: name, mimeType: mime, sizeBytes: body.byteLength, body })
          .canonicalMime,
      ).toBe(mime);
    expect(() =>
      validateUploadMeta({
        fileName: 'evil.exe',
        mimeType: 'application/octet-stream',
        sizeBytes: 10,
      }),
    ).toThrow(/not allowed/);
    expect(() =>
      validateUploadMeta({ fileName: 'a.zip', mimeType: 'application/zip', sizeBytes: 10 }),
    ).toThrow(/not allowed/);
    expect(() =>
      validateUploadMeta({
        fileName: 'a.pdf',
        mimeType: 'application/pdf',
        sizeBytes: MAX_FILE_BYTES + 1,
      }),
    ).toThrow(/25 MB/);
    expect(
      validateUploadMeta({
        fileName: 'a.pdf',
        mimeType: 'application/pdf',
        sizeBytes: MAX_FILE_BYTES,
      }).canonicalMime,
    ).toBe('application/pdf');
    expect(() =>
      validateUploadMeta({ fileName: 'a.pdf', mimeType: 'image/png', sizeBytes: 10 }),
    ).toThrow(/does not match/);
    expect(() =>
      validateUpload({
        fileName: 'fake.pdf',
        mimeType: 'application/pdf',
        sizeBytes: PNG.byteLength,
        body: PNG,
      }),
    ).toThrow(/content does not match/);
    expect(() =>
      validateUploadMeta({ fileName: 'a.pdf', mimeType: 'application/pdf', sizeBytes: 0 }),
    ).toThrow(/empty/);
  });
});

describe('access rules', () => {
  it('managers within org, tenants only own lease, cross-org/admin denied', async () => {
    expect(await access.canAccessTarget(manager, { kind: 'lease', id: 'lease-1' })).toBe(true);
    expect(await access.canAccessTarget(manager, { kind: 'property', id: 'prop-1' })).toBe(true);
    expect(await access.canAccessTarget(manager, { kind: 'unit', id: 'unit-1' })).toBe(true);
    expect(await access.canAccessTarget(manager, { kind: 'expense', id: 'expense-1' })).toBe(true);
    expect(
      await access.canAccessTarget(otherOrgManager, { kind: 'expense', id: 'expense-1' }),
    ).toBe(false);
    expect(await access.canAccessTarget(otherOrgManager, { kind: 'lease', id: 'lease-1' })).toBe(
      false,
    );
    expect(await access.canAccessTarget(tenant, { kind: 'lease', id: 'lease-1' })).toBe(true);
    expect(await access.canAccessTarget(tenant, { kind: 'property', id: 'prop-1' })).toBe(false);
    expect(await access.canAccessTarget(tenant, { kind: 'unit', id: 'unit-1' })).toBe(false);
    expect(await access.canAccessTarget(tenant, { kind: 'expense', id: 'expense-1' })).toBe(false);
    expect(
      await access.canAccessTarget({ ...manager, role: 'ADMIN' }, { kind: 'lease', id: 'lease-1' }),
    ).toBe(false);
    expect(
      await access.canAccessTarget(
        { ...tenant, tenantId: 'tenant-9' },
        { kind: 'lease', id: 'lease-1' },
      ),
    ).toBe(false);
  });

  it('what a tenant has signed stays theirs once they have moved out, and nothing else', async () => {
    const left: FileActor = { ...tenant, tenantId: 'tenant-left' };
    const signed = {
      ...{ id: 'signed-1', organizationId: 'org-1', leaseId: 'lease-1', kind: 'LEASE' },
      agreementFiles: [{ id: 'file-1' }],
    } as unknown as StoredDocument;
    const opens = (actor: FileActor, change: Partial<StoredDocument> = {}) =>
      access.canAccessDocument(actor, { ...signed, ...change });
    expect(await opens(left)).toBe(true);
    expect(await opens(tenant)).toBe(true);
    // Not what somebody else signed, what was only filed with the lease, or who somebody is.
    expect(await opens(left, { id: 'signed-2' })).toBe(false);
    expect(await opens(left, { agreementFiles: [] })).toBe(false);
    expect(await opens(left, { kind: 'ID' })).toBe(false);
    expect(await opens({ ...left, tenantId: 'tenant-9' })).toBe(false);
    expect(await opens({ ...left, organizationId: 'org-2' })).toBe(false);
    expect(await opens({ ...left, role: 'ADMIN' })).toBe(false);
    // The lease itself isn't theirs any more.
    expect(await access.canAccessTarget(left, { kind: 'lease', id: 'lease-1' })).toBe(false);
  });
});

describe('the receipts of a cost', () => {
  const cost = { kind: 'expense', id: 'expense-1' } as const;
  const bill = { fileName: 'bill.pdf', mimeType: 'application/pdf', body: PDF };

  it('are kept with it, and shown to whoever sees the cost', async () => {
    const svc = await service();
    const receipt = await svc.upload(manager, { target: cost, ...bill });
    expect(receipt).toMatchObject({ kind: 'RECEIPT', expenseId: 'expense-1', leaseId: null });
    expect(receipt.storageKey).toMatch(/^org\/org-1\/expense\/expense-1\/.+-bill\.pdf$/);
    expect((await svc.list(manager, cost)).map(({ id }) => id)).toEqual([receipt.id]);
    for (const other of [tenant, otherOrgManager])
      await expect(svc.getDocument(other, receipt.id)).rejects.toMatchObject({
        status: other === tenant ? 403 : 404,
      });
    const owner: FileActor = { subjectId: 'owner-1', organizationId: 'org-1', role: 'OWNER' };
    expect((await svc.getDocument(owner, receipt.id)).id).toBe(receipt.id);
    await expect(svc.upload(owner, { target: cost, ...bill })).rejects.toMatchObject({
      status: 403,
    });
    await expect(svc.upload(tenant, { target: cost, ...bill })).rejects.toMatchObject({
      status: 403,
    });
    await svc.delete(manager, receipt.id);
    expect(await svc.list(manager, cost)).toEqual([]);
  });

  it('are all it has, and nothing else has any', async () => {
    const svc = await service();
    for (const kind of ['PHOTO', 'LEASE', 'OTHER'] as const)
      await expect(svc.upload(manager, { target: cost, kind, ...bill })).rejects.toMatchObject({
        status: 400,
      });
    for (const target of [
      { kind: 'lease', id: 'lease-1' },
      { kind: 'property', id: 'prop-1' },
      { kind: 'unit', id: 'unit-1' },
    ] as const)
      await expect(svc.upload(manager, { target, kind: 'RECEIPT', ...bill })).rejects.toMatchObject(
        { status: 400 },
      );
  });
});

describe('the files of a message', () => {
  const message = { kind: 'message', id: 'message-1' } as const;

  it('come with it, and stay as they are', async () => {
    const repo = memoryRepo();
    const svc = await service(repo);
    const paper = { fileName: 'a.pdf', mimeType: 'application/pdf', body: PDF };
    // They are sent with a message, by nobody any other way.
    for (const who of [manager, tenant])
      await expect(svc.upload(who, { target: message, ...paper })).rejects.toMatchObject({
        status: 400,
      });
    const doc = await repo.create({
      ...{ organizationId: 'org-1', kind: 'OTHER', name: 'a.pdf', sizeBytes: 1 },
      ...{ leaseId: null, propertyId: null, unitId: null, messageId: 'message-1' },
      ...{ storageKey: 'org/org-1/message/a', mimeType: 'application/pdf' },
    });
    for (const who of [manager, tenant])
      await expect(svc.delete(who, doc.id)).rejects.toMatchObject({ status: 403 });
    expect(repo.rows).toHaveLength(1);
    // Tenants open what is in their own conversations.
    expect(await access.canAccessDocument(tenant, doc)).toBe(true);
    const neighbor = { ...tenant, tenantId: 'tenant-2' };
    expect(await access.canAccessDocument(neighbor, doc)).toBe(false);
    expect(await access.canAccessDocument(manager, doc)).toBe(true);
    for (const who of [otherOrgManager, { ...manager, role: 'OWNER' as const }])
      expect(await access.canAccessDocument(who, doc)).toBe(false);
  });
});

describe('the files of a house rule', () => {
  it('come with it, and are changed where it is', async () => {
    const repo = memoryRepo();
    const svc = await service(repo);
    for (const who of [manager, tenant])
      await expect(
        svc.upload(who, {
          target: { kind: 'rule', id: 'rule-1' },
          ...{ fileName: 'a.pdf', mimeType: 'application/pdf', body: PDF },
        }),
      ).rejects.toMatchObject({ status: 400 });
    const doc = await repo.create({
      ...{ organizationId: 'org-1', kind: 'OTHER', name: 'a.pdf', sizeBytes: 1 },
      ...{ leaseId: null, propertyId: null, unitId: null, houseRuleId: 'rule-1' },
      ...{ storageKey: 'org/org-1/rule/a', mimeType: 'application/pdf' },
    });
    for (const who of [manager, tenant])
      await expect(svc.delete(who, doc.id)).rejects.toMatchObject({ status: 403 });
    expect(repo.rows).toHaveLength(1);
    // Tenants open what counts in their own home, and owners what counts in what they own.
    for (const who of [manager, tenant, { ...manager, role: 'OWNER' as const }])
      expect(await access.canAccessDocument(who, doc)).toBe(true);
    for (const who of [otherOrgManager, { ...tenant, tenantId: 'tenant-2' }])
      expect(await access.canAccessDocument(who, doc)).toBe(false);
  });
});

describe('a helper and the files', () => {
  const helper = (...areas: Area[]): FileActor => ({
    subjectId: 'u4',
    organizationId: 'org-1',
    role: 'HELPER',
    areas,
  });
  const file = (over: Partial<StoredDocument>): StoredDocument => ({
    id: 'file',
    organizationId: 'org-1',
    kind: 'OTHER',
    leaseId: null,
    propertyId: null,
    unitId: null,
    name: 'file',
    storageKey: 'org/org-1/file',
    mimeType: 'application/pdf',
    sizeBytes: 1,
    createdAt: new Date(0),
    ...over,
  });
  const [lease, home] = [{ leaseId: 'lease-1' }, { unitId: 'unit-1' }];
  const one = { id: 'one' };

  /** Whose file it is, by the first letters of the areas: R, L, M. */
  it.each<[string, Partial<StoredDocument>, string]>([
    ['the lease', { ...lease, kind: 'LEASE' }, 'L'],
    ['somebody’s ID', { ...lease, kind: 'ID' }, 'L'],
    ['a photo on the lease', { ...lease, kind: 'PHOTO' }, 'L'],
    ['the letter about a deposit', { ...lease, kind: 'NOTICE', depositLetterOf: one }, 'M'],
    ['a paper of the building', { propertyId: 'prop-1' }, 'L'],
    ['a photo of the building', { propertyId: 'prop-1', kind: 'PHOTO' }, 'RLM'],
    ['a photo of the home', { ...home, kind: 'PHOTO' }, 'RLM'],
    ['a photo of a repair', { ...home, kind: 'PHOTO', maintenancePhoto: one }, 'R'],
    ['a receipt', { expenseId: 'expense-1', kind: 'RECEIPT' }, 'M'],
    ['what a deposit paid for', { depositDeductionId: 'paint-1', kind: 'RECEIPT' }, 'M'],
    ['a photo of the move', { conditionEntryId: 'entry-1', kind: 'PHOTO' }, 'RLM'],
    ['what came with a message', { messageId: 'message-1' }, 'L'],
    ['a photo in a message', { messageId: 'message-1', kind: 'PHOTO' }, 'L'],
    ['what says a house rule', { houseRuleId: 'rule-1' }, 'L'],
  ])('sees %s when it belongs to their work', async (_what, over, whose) => {
    const doc = file(over);
    for (const area of AREAS)
      expect(await access.canAccessDocument(helper(area), doc), area).toBe(whose.includes(area[0]));
    expect(await access.canAccessDocument(manager, doc)).toBe(true);
    // Nobody sees more for having two areas than they would with each of them.
    expect(await access.canAccessDocument(helper('REPAIRS', 'LEASING'), doc)).toBe(
      /[RL]/.test(whose),
    );
    expect(await access.canAccessDocument(helper(), doc)).toBe(false);
    const elsewhere = { ...helper(...AREAS), organizationId: 'org-2' };
    expect(await access.canAccessDocument(elsewhere, doc)).toBe(false);
  });

  it.each<[FileTarget['kind'], string, string]>([
    ['lease', 'lease-1', 'L'],
    ['property', 'prop-1', 'RL'],
    ['unit', 'unit-1', 'RL'],
    ['expense', 'expense-1', 'M'],
    ['deduction', 'paint-1', 'M'],
    ['condition', 'entry-1', 'RLM'],
  ])('adds files to a %s when it belongs to their work', async (kind, id, whose) => {
    for (const area of AREAS)
      expect(await access.canAccessTarget(helper(area), { kind, id }), area).toBe(
        whose.includes(area[0]),
      );
    expect(await access.canAccessTarget(helper(...AREAS), { kind, id: 'else' })).toBe(false);
  });

  it('who has only the repairs adds photos of a home, and no papers', async () => {
    const svc = await service();
    const target = { kind: 'unit', id: 'unit-1' } as const;
    const photo = { target, kind: 'PHOTO', fileName: 'a.png', mimeType: 'image/png', body: PNG };
    const paper = { target, fileName: 'a.pdf', mimeType: 'application/pdf', body: PDF };
    const [repairs, leasing, books] = AREAS.map((area) => helper(area));
    const added = await svc.upload(repairs, photo as Parameters<typeof svc.upload>[1]);
    await expect(svc.upload(repairs, paper)).rejects.toMatchObject({ status: 403 });
    await expect(
      svc.upload(books, photo as Parameters<typeof svc.upload>[1]),
    ).rejects.toMatchObject({ status: 403 });
    const plan = await svc.upload(leasing, paper);
    // Lists leave out what they can't open.
    const listed = async (who: FileActor) => (await svc.list(who, target)).map(({ id }) => id);
    expect((await listed(leasing)).sort()).toEqual([added.id, plan.id].sort());
    expect(await listed(repairs)).toEqual([added.id]);
    await expect(svc.getDocument(repairs, plan.id)).rejects.toMatchObject({ status: 403 });
    // Whoever keeps the books looks at the photo, but it isn't theirs to take away.
    expect((await svc.getDocument(books, added.id)).id).toBe(added.id);
    await expect(svc.delete(books, added.id)).rejects.toMatchObject({ status: 403 });
    await expect(svc.delete(repairs, plan.id)).rejects.toMatchObject({ status: 403 });
    await svc.delete(repairs, added.id);
    await svc.delete(leasing, plan.id);
    expect(await listed(manager)).toEqual([]);
  });
});

describe('file service with local adapter', () => {
  it('uploads, lists, previews/downloads and deletes for lease, property and unit', async () => {
    const svc = await service();
    const leaseDoc = await svc.upload(manager, {
      target: { kind: 'lease', id: 'lease-1' },
      fileName: 'lease.pdf',
      mimeType: 'application/pdf',
      kind: 'LEASE',
      body: PDF,
    });
    const propDoc = await svc.upload(manager, {
      target: { kind: 'property', id: 'prop-1' },
      fileName: 'front.jpg',
      mimeType: 'image/jpeg',
      kind: 'PHOTO',
      body: JPG,
    });
    const unitDoc = await svc.upload(manager, {
      target: { kind: 'unit', id: 'unit-1' },
      fileName: 'unit.png',
      mimeType: 'image/png',
      body: PNG,
    });
    expect(leaseDoc).toMatchObject({
      leaseId: 'lease-1',
      sizeBytes: PDF.byteLength,
      mimeType: 'application/pdf',
    });
    expect((await svc.list(manager, { kind: 'lease', id: 'lease-1' })).map((d) => d.id)).toEqual([
      leaseDoc.id,
    ]);
    expect((await svc.list(manager, { kind: 'property', id: 'prop-1' }))[0].id).toBe(propDoc.id);
    const got = await svc.download(tenant, leaseDoc.id); // tenant may read own-lease file
    expect(Buffer.from(got.body).equals(Buffer.from(PDF))).toBe(true);
    await expect(svc.download(tenant, propDoc.id)).rejects.toMatchObject({ status: 403 });
    await expect(svc.download(otherOrgManager, unitDoc.id)).rejects.toMatchObject({ status: 404 });
    await expect(
      svc.upload(tenant, {
        target: { kind: 'property', id: 'prop-1' },
        fileName: 'x.jpg',
        mimeType: 'image/jpeg',
        body: JPG,
      }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      svc.upload(manager, {
        target: { kind: 'lease', id: 'lease-1' },
        fileName: 'big.pdf',
        mimeType: 'application/pdf',
        body: PDF,
      }),
    ).resolves.toBeTruthy();
    await svc.delete(manager, leaseDoc.id);
    await expect(svc.download(manager, leaseDoc.id)).rejects.toMatchObject({ status: 404 });
  });
  it('rejects signed upload on local driver with 501 guidance', async () => {
    const svc = await service();
    await expect(
      svc.createSignedUpload(manager, {
        target: { kind: 'lease', id: 'lease-1' },
        fileName: 'a.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 10,
      }),
    ).rejects.toMatchObject({ status: 501 });
  });
});

describe('adapters and config', () => {
  it('local adapter round-trips and blocks traversal', async () => {
    const dir = await mkdtemp(path.join(process.cwd(), 'tests/storage/.tmp-local-'));
    dirs.push(dir);
    const a = new LocalStorageAdapter(dir);
    await a.put('org/o/lease/l/a.pdf', PDF, 'application/pdf');
    expect(Buffer.from((await a.get('org/o/lease/l/a.pdf'))!.body).equals(Buffer.from(PDF))).toBe(
      true,
    );
    await expect(a.put('../escape.pdf', PDF, 'application/pdf')).rejects.toBeTruthy();
    expect(await a.getSignedUrl('x', { method: 'GET' })).toBeNull();
    await a.delete('org/o/lease/l/a.pdf');
    expect(await a.get('org/o/lease/l/a.pdf')).toBeNull();
  });
  it('config selects local by default and requires secrets for s3', () => {
    expect(createStorageAdapter({}).driver).toBe('local');
    expect(() => createStorageAdapter({ STORAGE_DRIVER: 's3' })).toThrow(/requires/);
    expect(
      createStorageAdapter({
        S3_BUCKET: 'b',
        S3_ACCESS_KEY_ID: 'a',
        S3_SECRET_ACCESS_KEY: 's',
        S3_ENDPOINT: 'http://localhost:9000',
      }).driver,
    ).toBe('s3');
  });
  it('s3 adapter SigV4-signs PUT/GET and presigns URLs (fake fetch)', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fakeFetch = async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return new Response(PDF, { status: 200, headers: { 'content-type': 'application/pdf' } });
    };
    const s3 = new S3StorageAdapter(
      {
        endpoint: 'http://localhost:9000',
        bucket: 'docs',
        region: 'us-east-1',
        accessKeyId: 'minio',
        secretAccessKey: 'secretsecret',
        forcePathStyle: true,
      },
      fakeFetch as typeof fetch,
    );
    await s3.put('org/o/a.pdf', PDF, 'application/pdf');
    expect(calls[0].url).toBe('http://localhost:9000/docs/org/o/a.pdf');
    expect(String((calls[0].init?.headers as Record<string, string>).Authorization)).toMatch(
      /^AWS4-HMAC-SHA256 Credential=minio\//,
    );
    expect(Buffer.from((await s3.get('org/o/a.pdf'))!.body).equals(Buffer.from(PDF))).toBe(true);
    const url = await s3.getSignedUrl('org/o/a.pdf', { method: 'GET', expiresInSeconds: 60 });
    expect(url).toContain('X-Amz-Signature=');
    expect(url).toContain('X-Amz-Expires=60');
  });
});
