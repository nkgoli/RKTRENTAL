import './mocks';
import sharp from 'sharp';
import { db } from './frame';
import type { Office } from './landlord';
import { helpers, type Person } from './mix';
import { form, get, keepsLandlordsApart, params, post, suite } from './suite';

/** Both sides of the lease that Tess has signed. */
const both: Person[] = ['manager', 'tenant'];

const photo = async () => {
  const create = { width: 80, height: 60, channels: 3, background: '#77aa99' } as const;
  const body = new Uint8Array(await sharp({ create }).jpeg().toBuffer());
  return new File([body], 'plain.jpg', { type: 'image/jpeg' });
};
/** What somebody has seen who has the report open. */
const seen = async (of: Office): Promise<[string, number]> => {
  const id = of.condition.report;
  return [id, (await db.conditionReport.findUniqueOrThrow({ where: { id } })).version];
};

keepsLandlordsApart([
  suite('condition', () => import('@/components/condition/actions'), helpers, {
    loadConditionAction: [
      { works: both, send: (of) => [of.lease.signed, 'move-in'] },
      { works: both, send: (of) => [of.lease.signed, 'move-out'] },
    ],
    // There is none yet for the others who live there.
    startReportAction: {
      works: ['manager', 'neighbor'],
      send: (of) => [of.lease.neighbor, 'move-in'],
    },
    addRoomAction: { works: both, send: (of) => [of.condition.report, 'Balcony'] },
    renameRoomAction: { works: both, send: (of) => [of.condition.room, 'Pantry'] },
    moveRoomAction: [
      { works: both, send: (of) => [of.condition.room, 'down'] },
      { works: both, send: (of) => [of.condition.empty, 'up'] },
    ],
    removeRoomAction: { works: both, send: (of) => [of.condition.empty] },
    addNoteAction: { works: both, send: (of) => [of.condition.room, 'A chip in the sink'] },
    changeNoteAction: [
      { send: (of) => [of.condition.note, 'A chip in the sink'] },
      { works: ['tenant'], send: (of) => [of.condition.hers, 'A chip in the sink'] },
    ],
    moveEntryAction: [
      { send: (of) => [of.condition.photo, of.condition.empty] },
      { works: ['tenant'], send: (of) => [of.condition.hers, of.condition.empty] },
    ],
    removeEntryAction: [
      { send: (of) => [of.condition.note] },
      { send: (of) => [of.condition.photo] },
      { works: ['tenant'], send: (of) => [of.condition.hers] },
      { works: ['tenant'], send: (of) => [of.condition.herPhoto] },
    ],
    saveDayAction: { send: (of) => [of.condition.report, of.day.today] },
    confirmReportAction: { works: both, send: seen },
    signedOnPaperAction: {
      send: async (of) => {
        const { name } = await db.tenant.findUniqueOrThrow({ where: { id: of.tenant.tess } });
        return [...(await seen(of)), [name], of.day.today];
      },
    },
    notOnPaperAction: { send: (of) => [of.condition.onPaper] },
  }),
  suite('api/condition', () => import('@/app/api/condition/route'), helpers, {
    POST: {
      works: both,
      send: async (of) => [
        post('/api/condition', form({ room: of.condition.room, file: await photo() })),
      ],
    },
  }),
  suite('api/condition/[id]', () => import('@/app/api/condition/[id]/route'), helpers, {
    GET: {
      works: both,
      send: (of) => [get('/api/condition/x'), params({ id: of.condition.report })],
    },
  }),
]);
