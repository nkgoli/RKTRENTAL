import './mocks';
import { readStatement } from '@/lib/deposits/store';
import { db } from './frame';
import type { Office } from './landlord';
import { form, get, keepsLandlordsApart, params, suite } from './suite';

const lamp = (over: Record<string, string> = {}) => form({ what: 'A lamp', amount: '45', ...over });
/** Tess has said that she leaves, so she can say where her deposit should go. */
const leaving = async (of: Office): Promise<[string, string]> => {
  const id = of.lease.signed;
  await db.lease.update({ where: { id }, data: { moveOutDate: new Date(of.day.next) } });
  return [id, '1 New Street'];
};
/** What somebody has seen who sends the statement about Gus. */
const seen = async (of: Office): Promise<[string, string, FormData]> => {
  const id = of.lease.gone;
  const { organizationId } = await db.lease.findUniqueOrThrow({ where: { id } });
  const { seen } = (await readStatement(db, organizationId, id, new Date()))!;
  const today = new Date().toISOString().slice(0, 10);
  return [id, seen, form({ email: 'on', paidWith: 'CASH', date: today })];
};

keepsLandlordsApart([
  suite('deposit', () => import('@/components/deposit/actions'), ['books'], {
    loadDepositAction: [{ send: (of) => [of.lease.gone] }, { send: (of) => [of.lease.settled] }],
    saveDeductionAction: [
      { send: (of) => [of.lease.gone, null, lamp({ room: of.condition.hall })] },
      { send: (of) => [of.lease.gone, of.deduction, lamp()] },
    ],
    removeDeductionAction: { send: (of) => [of.deduction] },
    saveAmountAction: [
      { send: (of) => [of.lease.gone, 'held', '1,200'] },
      { send: (of) => [of.lease.gone, 'interest', '12'] },
    ],
    saveOwnAddressAction: { send: (of) => [of.lease.gone, '1 New Street'] },
    saveNoteAction: { send: (of) => [of.lease.gone, 'Thank you.'] },
    saveDueAction: { send: (of) => [of.lease.gone, of.day.far] },
    saveForwardingAction: [
      { send: (of) => [of.lease.gone, '1 New Street'] },
      { works: ['manager', 'tenant'], send: leaving },
    ],
    sendStatementAction: { send: seen },
    emailStatementAction: { send: (of) => [of.lease.settled] },
    reopenStatementAction: { send: (of) => [of.lease.settled] },
  }),
  suite('api/deposits/[id]', () => import('@/app/api/deposits/[id]/route'), ['books'], {
    GET: {
      tells: /%PDF-1/,
      send: (of) => [get('/api/deposits/x'), params({ id: of.lease.gone })],
    },
  }),
]);
