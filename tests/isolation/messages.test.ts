import './mocks';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import type { Office } from './landlord';
import type { Person } from './mix';
import { form, get, keepsLandlordsApart, post, suite } from './suite';

/** Both sides of what Tess and her landlord write to each other. */
const both: Person[] = ['manager', 'tenant'];
/** Tenants always read a conversation of their own, whatever they ask for. */
const everybody: Person[] = ['manager', 'tenant', 'neighbor'];

const photo = async () => {
  const create = { width: 80, height: 60, channels: 3, background: '#77aa99' } as const;
  const body = new Uint8Array(await sharp({ create }).jpeg().toBuffer());
  return new File([body], 'plain.jpg', { type: 'image/jpeg' });
};
const pdf = () => new File(['%PDF-1.4\n%%EOF\n'], 'plain.pdf', { type: 'application/pdf' });
const read =
  (query: (of: Office) => Record<string, string>) =>
  (of: Office): [Request] => [get('/api/messages', query(of))];
const send = (fields: Record<string, string | File | File[]>): [Request] => [
  post('/api/messages', form({ text: 'Plain words', key: randomUUID(), ...fields })),
];

keepsLandlordsApart([
  suite('api/messages', () => import('@/app/api/messages/route'), ['leasing'], {
    GET: [
      { works: everybody, send: read(() => ({})) },
      { works: everybody, send: read((of) => ({ with: of.tenant.tess })) },
      { works: everybody, send: read((of) => ({ with: of.roommates })) },
      { works: everybody, send: read((of) => ({ sent: of.message.everyone, people: '1' })) },
      // Only what was said before: it is there, or it isn't.
      { works: both, send: read((of) => ({ with: of.tenant.tess, before: '3' })) },
      {
        works: ['manager', 'neighbor'],
        send: read((of) => ({ with: of.tenant.ned, before: '9' })),
      },
      { send: read((of) => ({ with: of.roommates, before: '9' })) },
    ],
    POST: [
      { works: both, send: (of) => send({ with: of.tenant.tess }) },
      {
        works: ['manager', 'neighbor'],
        send: async (of) => send({ with: of.tenant.ned, file: [await photo(), pdf()] }),
      },
      { send: (of) => send({ with: of.roommates }) },
      { send: (of) => send({ building: of.property.court }) },
      // Sent again, it is the one that is there. For everybody else its key is a word like any other.
      { works: ['tenant'], send: (of) => send({ with: of.tenant.tess, key: of.message.key }) },
      { works: [], send: (of) => send({ with: of.tenant.ned, key: of.message.key }) },
    ],
  }),
  suite('api/messages/seen', () => import('@/app/api/messages/seen/route'), ['leasing'], {
    POST: [
      {
        works: both,
        send: (of) => [post('/api/messages/seen', { with: of.tenant.tess, number: 99 })],
      },
      {
        works: ['manager', 'neighbor'],
        send: (of) => [post('/api/messages/seen', { with: of.tenant.ned, number: 99 })],
      },
      { send: (of) => [post('/api/messages/seen', { with: of.tenant.tess, unread: true })] },
    ],
  }),
]);
