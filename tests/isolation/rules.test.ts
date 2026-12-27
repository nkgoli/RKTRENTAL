import './mocks';
import { randomUUID } from 'node:crypto';
import { buildingPlace, EVERYWHERE, leasePlace } from '@/lib/rules/core';
import { form, get, keepsLandlordsApart, params, post, suite } from './suite';

const pdf = () => new File(['%PDF-1.4\n%%EOF\n'], 'plain.pdf', { type: 'application/pdf' });
const save = (fields: Record<string, string | File> = {}): [Request] => [
  post(
    '/api/house-rules',
    form({
      ...{ title: 'Plain title', text: 'Plain words', place: EVERYWHERE, startsOn: '2099-01-01' },
      ...{ tell: 'on', key: randomUUID(), ...fields },
    }),
  ),
];

keepsLandlordsApart([
  suite('api/house-rules', () => import('@/app/api/house-rules/route'), ['leasing'], {
    POST: [
      { send: () => save() },
      { send: (of) => save({ place: buildingPlace(of.property.court), file: pdf() }) },
      { send: (of) => save({ place: leasePlace(of.lease.neighbor) }) },
      // Changed, with and without the file it had.
      { send: (of) => save({ id: of.rule.court.id, keep: of.rule.court.file }) },
      { send: (of) => save({ id: of.rule.hers.id, place: leasePlace(of.lease.signed) }) },
      // Of another rule.
      { send: (of) => save({ id: of.rule.hers.id, keep: of.rule.his.file }) },
      // Sent again, it is the one that is there. For everybody else its key is a word like any other.
      { send: (of) => save({ key: of.rule.court.key }) },
    ],
  }),
  suite('leases/rules/actions', () => import('@/app/(manager)/leases/rules/actions'), ['leasing'], {
    loadRulesAction: { send: () => [] },
    loadLeaseRulesAction: [{ send: (of) => [of.lease.signed] }, { send: (of) => [of.lease.draft] }],
    removeRuleAction: [
      { send: (of) => [of.rule.everywhere.id, true] },
      { send: (of) => [of.rule.his.id, false] },
    ],
    putBackRuleAction: { send: (of) => [of.rule.gone.id] },
    tellRuleAction: { send: (of) => [of.rule.court.id] },
  }),
  suite(
    'leases/rules/[id]/print',
    () => import('@/app/(manager)/leases/rules/[id]/print/route'),
    ['leasing'],
    {
      GET: {
        tells: /%PDF-1/,
        send: (of) => [get('/leases/rules/x/print'), params({ id: of.rule.court.id })],
      },
    },
  ),
]);
