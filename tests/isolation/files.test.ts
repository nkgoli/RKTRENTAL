import './mocks';
import sharp from 'sharp';
import type { Office } from './landlord';
import { helpers, type Helper, type Person } from './mix';
import { form, get, keepsLandlordsApart, params, post, suite } from './suite';

/** Who may read what belongs to the lease that Tess and Oscar signed. */
const parties: Person[] = ['manager', 'tenant', 'owner'];
/** Who may read what belongs to Oscar's property. */
const landlords: Person[] = ['manager', 'owner'];
/** Who may read what became of Ned's deposit. */
const settled: Person[] = ['manager', 'neighbor', 'owner'];
/** Who writes to Tess, and who writes to Ned. */
const talk: Person[] = ['manager', 'tenant'];
const hisTalk: Person[] = ['manager', 'neighbor'];
/** Who may read the house rules of all homes, of Oscar's building, and of Ned's lease. */
const everybody: Person[] = ['manager', 'tenant', 'neighbor', 'owner', 'otherOwner'];
const court: Person[] = ['manager', 'tenant', 'neighbor', 'owner'];

const pdf = () => new File(['%PDF-1.4\n%%EOF\n'], 'plain.pdf', { type: 'application/pdf' });
const photo = () =>
  new File([new Uint8Array([0xff, 0xd8, 0xff, 0xfe]), 'plain'], 'plain.jpg', {
    type: 'image/jpeg',
  });
const plainHomes = {
  name: 'Plain Homes',
  address: '1 Plain Street',
  phone: '(512) 555-0149',
  email: 'office@plain.example',
};
const sign = async () => {
  const blue = { width: 30, height: 30, channels: 3, background: '#224488' } as const;
  const picture = await sharp({ create: blue }).png().toBuffer();
  return new File([new Uint8Array(picture)], 'sign.png', { type: 'image/png' });
};
const read = (id: string, query: Record<string, string> = {}) =>
  [get('/api/files/x', query), params({ id })] as [Request, { params: Promise<{ id: string }> }];

/** Papers are for leasing and receipts for the books. Anybody on the team sees what a home looks like. */
const papers: Helper[] = ['leasing'];
const receipts: Helper[] = ['books'];
const pictures: Helper[] = ['repairs', 'leasing'];
const reads = [
  { works: parties, by: papers, send: (of: Office) => read(of.file.lease) },
  { works: landlords, by: papers, send: (of: Office) => read(of.file.id) },
  { works: landlords, by: helpers, send: (of: Office) => read(of.file.photo) },
  { works: landlords, by: receipts, send: (of: Office) => read(of.file.receipt) },
  // How a home was is seen by both sides, what a deposit pays for only once they are told.
  { works: parties, by: helpers, send: (of: Office) => read(of.file.sink) },
  { works: landlords, by: receipts, send: (of: Office) => read(of.file.bill) },
  { works: settled, by: receipts, send: (of: Office) => read(of.file.cleaner) },
  { works: settled, by: receipts, send: (of: Office) => read(of.file.letter), tells: /%PDF-1/ },
  // What came with a message stays between those who wrote to each other.
  { works: talk, by: papers, send: (of: Office) => read(of.file.map) },
  { works: talk, by: papers, send: (of: Office) => read(of.file.gate) },
  { works: hisTalk, by: papers, send: (of: Office) => read(of.file.dark) },
  { works: everybody, by: papers, send: (of: Office) => read(of.rule.everywhere.file) },
  { works: court, by: papers, send: (of: Office) => read(of.rule.court.file) },
  { works: settled, by: papers, send: (of: Office) => read(of.rule.his.file) },
  { by: papers, send: (of: Office) => read(of.rule.gone.file) },
];
const setCover = {
  by: pictures,
  send: (of: Office): [Request] => [
    post('/api/files/cover', {
      targetType: 'property',
      targetId: of.property.court,
      documentId: of.file.photo,
    }),
  ],
};
const reorder = {
  by: pictures,
  send: (of: Office): [Request] => [
    post('/api/files/reorder', {
      targetType: 'property',
      targetId: of.property.court,
      orderedIds: [of.file.photo, of.file.cover],
    }),
  ],
};
/** Something about a file is changed by hand. */
const change = (id: string, what: Record<string, unknown>) =>
  [post('/api/files/x', what, 'PATCH'), params({ id })] as [
    Request,
    { params: Promise<{ id: string }> },
  ];
const newFile = { fileName: 'new.pdf', mimeType: 'application/pdf', sizeBytes: 15, kind: 'OTHER' };

keepsLandlordsApart([
  suite('api/files', () => import('@/app/api/files/route'), [], {
    GET: [
      {
        works: parties,
        by: papers,
        send: (of) => [get('/api/files', { targetType: 'lease', targetId: of.lease.signed })],
      },
      {
        works: landlords,
        by: pictures,
        send: (of) => [get('/api/files', { targetType: 'property', targetId: of.property.court })],
      },
      {
        works: landlords,
        by: pictures,
        send: (of) => [get('/api/files', { targetType: 'unit', targetId: of.unit.vacant })],
      },
      {
        works: landlords,
        by: receipts,
        send: (of) => [get('/api/files', { targetType: 'expense', targetId: of.expense })],
      },
      {
        works: landlords,
        by: receipts,
        send: (of) => [get('/api/files', { targetType: 'deduction', targetId: of.deduction })],
      },
    ],
    POST: [
      {
        works: ['manager', 'tenant'],
        by: papers,
        send: (of) => [post('/api/files', form({ leaseId: of.lease.signed, file: pdf() }))],
      },
      {
        by: pictures,
        send: (of) => [
          post('/api/files', form({ unitId: of.unit.vacant, kind: 'PHOTO', file: photo() })),
        ],
      },
      {
        by: receipts,
        send: (of) => [
          post('/api/files', form({ targetType: 'expense', targetId: of.expense, file: pdf() })),
        ],
      },
      {
        by: receipts,
        send: (of) => [
          post(
            '/api/files',
            form({ targetType: 'deduction', targetId: of.deduction, file: pdf() }),
          ),
        ],
      },
    ],
  }),
  suite('api/files/[id]', () => import('@/app/api/files/[id]/route'), [], {
    GET: [
      ...reads,
      { works: parties, by: papers, send: (of) => read(of.file.lease, { meta: '1' }) },
    ],
    DELETE: [
      { by: pictures, send: (of) => read(of.file.photo) },
      { by: receipts, send: (of) => read(of.file.receipt) },
      { by: receipts, send: (of) => read(of.file.bill) },
    ],
    PATCH: [
      { by: papers, send: (of) => change(of.file.lease, { name: 'Lease', kind: 'ADDENDUM' }) },
      { by: papers, send: (of) => change(of.file.pool, { leftOut: true }) },
      { by: pictures, send: (of) => change(of.file.photo, { caption: 'From the street' }) },
      {
        by: papers,
        send: (of) =>
          change(of.file.lease, { targetType: 'property', targetId: of.property.court }),
      },
      {
        by: papers,
        send: (of) => change(of.file.room, { targetType: 'lease', targetId: of.lease.signed }),
      },
      {
        by: pictures,
        send: (of) => change(of.file.photo, { targetType: 'unit', targetId: of.unit.vacant }),
      },
    ],
  }),
  suite('api/files/[id]/places', () => import('@/app/api/files/[id]/places/route'), [], {
    GET: [
      { by: papers, send: (of) => read(of.file.lease) },
      { by: pictures, send: (of) => read(of.file.photo) },
    ],
  }),
  suite('api/files/[id]/download', () => import('@/app/api/files/[id]/download/route'), [], {
    GET: reads,
  }),
  suite('api/files/[id]/preview', () => import('@/app/api/files/[id]/preview/route'), [], {
    GET: reads,
  }),
  suite('api/files/cover', () => import('@/app/api/files/cover/route'), [], {
    POST: setCover,
    PATCH: setCover,
    PUT: setCover,
  }),
  suite('api/files/reorder', () => import('@/app/api/files/reorder/route'), [], {
    POST: reorder,
    PATCH: reorder,
    PUT: reorder,
  }),
  suite('api/files/upload-url', () => import('@/app/api/files/upload-url/route'), [], {
    POST: [
      {
        works: ['manager', 'tenant'],
        by: papers,
        send: (of) => [
          post('/api/files/upload-url', {
            ...newFile,
            targetType: 'lease',
            targetId: of.lease.signed,
          }),
        ],
      },
      {
        by: receipts,
        send: (of) => [
          post('/api/files/upload-url', {
            ...{ ...newFile, kind: 'RECEIPT' },
            ...{ targetType: 'expense', targetId: of.expense },
          }),
        ],
      },
    ],
  }),
  suite(
    'api/files/upload-url/complete',
    () => import('@/app/api/files/upload-url/complete/route'),
    [],
    {
      POST: [
        {
          works: ['manager', 'tenant'],
          by: papers,
          send: (of) => [
            post('/api/files/upload-url/complete', {
              ...newFile,
              targetType: 'lease',
              targetId: of.lease.signed,
              storageKey: of.file.uploaded,
            }),
          ],
        },
      ],
    },
  ),
  suite('api/company', () => import('@/app/api/company/route'), [], {
    POST: [
      {
        send: async () => [post('/api/company', form({ ...plainHomes, logo: await sign() }))],
      },
      { send: () => [post('/api/company', form({ ...plainHomes, remove: 'on' }))] },
    ],
  }),
  suite('logo/[file]', () => import('@/app/logo/[file]/route'), [], {
    GET: { nobodys: 'Whoever gets an email of a company sees its logo.' },
  }),
  suite('find', () => import('@/app/(manager)/find/route'), helpers, {
    POST: { send: () => [post('/find', { q: 'tess' })] },
  }),
  suite('leases/[id]/print', () => import('@/app/(manager)/leases/[id]/print/route'), ['leasing'], {
    GET: [
      {
        tells: /%PDF-1/,
        send: (of) => [get('/leases/x/print'), params({ id: of.lease.sent })],
      },
      {
        tells: /%PDF-1/,
        send: (of) => [get('/leases/x/print'), params({ id: of.lease.draft })],
      },
    ],
  }),
  suite(
    'leases/[id]/result',
    () => import('@/app/(manager)/leases/[id]/result/route'),
    ['leasing'],
    {
      GET: {
        send: (of) => [
          get('/leases/x/result', { saved: 'notice', scope: 'unit' }),
          params({ id: of.lease.signed }),
        ],
      },
    },
  ),
  suite(
    'leases/draft-deleted',
    () => import('@/app/(manager)/leases/draft-deleted/route'),
    ['leasing'],
    {
      GET: {
        send: (of) => [
          get('/leases/draft-deleted', {
            to: 'unit',
            unit: of.unit.vacant,
            notice: 'draft-deleted',
          }),
        ],
      },
    },
  ),
  suite('maintenance/form', () => import('@/app/(manager)/maintenance/form/route'), ['repairs'], {
    POST: [
      {
        send: (of) => [
          post(
            '/maintenance/form',
            form({
              ...{ title: 'Door squeaks', description: 'In the hall', priority: 'HIGH' },
              place: `unit:${of.unit.signed}`,
              tenantId: of.tenant.tess,
              photo: photo(),
            }),
          ),
        ],
      },
      {
        send: (of) => [
          post(
            '/maintenance/form',
            form({
              ...{ title: 'Door squeaks', priority: 'HIGH', vendor: 'Al' },
              place: `property:${of.property.court}`,
              tenantId: of.tenant.ned,
            }),
          ),
        ],
      },
    ],
  }),
  suite(
    'maintenance/[id]/edit/data',
    () => import('@/app/(manager)/maintenance/[id]/edit/data/route'),
    ['repairs'],
    {
      POST: [
        {
          send: async (of) => [
            post(
              '/maintenance/x/edit/data',
              form({
                ...{ operation: 'save', title: 'Door squeaks', description: 'In the hall' },
                ...{ priority: 'LOW', status: 'IN_PROGRESS', vendor: 'Al' },
                place: `unit:${of.unit.vacant}`,
                updatedAt: of.repaired,
              }),
            ),
            params({ id: of.repair }),
          ],
        },
        {
          send: (of) => [
            post(
              '/maintenance/x/edit/data',
              form({
                ...{ operation: 'save', title: 'Door squeaks', description: 'In the hall' },
                ...{ priority: 'LOW', status: 'NEW', reportedOn: of.day.today },
                tenantId: of.tenant.ned,
                updatedAt: of.shared.updated,
              }),
            ),
            params({ id: of.shared.id }),
          ],
        },
        {
          send: (of) => [
            post('/maintenance/x/edit/data', form({ operation: 'comment', comment: 'On my way' })),
            params({ id: of.repair }),
          ],
        },
        {
          send: (of) => [
            post('/maintenance/x/edit/data', form({ operation: 'photo', photo: photo() })),
            params({ id: of.shared.id }),
          ],
        },
      ],
    },
  ),
  suite('returns/export', () => import('@/app/(manager)/returns/export/route'), ['books'], {
    GET: [
      { send: () => [get('/returns/export')] },
      { send: (of) => [get('/returns/export', { property: of.property.court })] },
    ],
  }),
  suite('taxes/export', () => import('@/app/(manager)/taxes/export/route'), ['books'], {
    GET: { send: () => [get('/taxes/export')] },
  }),
  suite('tenants/result', () => import('@/app/(manager)/tenants/result/route'), [], {
    // It only says again what it was told.
    GET: {
      works: [],
      send: (of) => [get('/tenants/result', { tenantId: of.tenant.tess, notice: 'updated' })],
    },
  }),
]);
