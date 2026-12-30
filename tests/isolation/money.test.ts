import './mocks';
import { vi } from 'vitest';
import { interestField } from '@/lib/taxes/input';
import { payload } from '../analysis/fixture';
import type { Office } from './landlord';
import { form, keepsLandlordsApart, suite } from './suite';

const expense = { category: 'UTILITIES', amount: '80', vendor: 'Plain Power' };
const income = { category: 'LAUNDRY', amount: '80', payer: 'Plain Laundry' };
const loan = { monthlyPayment: '900', lender: 'Plain Bank' };
const worth = { amount: '700,000', valuedOn: '2026-01-15', source: 'Plain guess' };
const payout = { amount: '100', kept: '10', paidWith: 'CASH' };
const storage = { name: 'Storage', amount: '25', from: 'start', key: 'e'.repeat(24) };
// Whoever switches online payments off needs a server that knows Stripe. Nothing here asks it anything.
vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_none');

keepsLandlordsApart([
  suite('money', () => import('@/app/(manager)/money/actions'), ['books'], {
    loadMoneyAction: { send: () => [] },
    loadCostsAction: [
      { send: (of) => [of.property.court, 'REPAIRS', of.month.late as `${number}-${number}`] },
      { send: (of) => [null, 'REPAIRS', of.month.late as `${number}-${number}`] },
    ],
    loadIncomeAction: [
      { send: (of) => [of.property.court, 'STORAGE', of.month.late as `${number}-${number}`] },
      { send: (of) => [null, 'STORAGE', of.month.late as `${number}-${number}`] },
    ],
  }),
  suite('payments', () => import('@/app/(manager)/payments/actions'), ['books'], {
    savePaymentAction: [
      {
        send: (of) => [
          null,
          form({
            leaseId: of.lease.signed,
            key: 'a'.repeat(24),
            amount: '100',
            date: of.day.today,
            paidWith: 'CASH',
          }),
        ],
      },
      {
        send: (of) => [
          of.payment.check,
          form({ amount: '1000', date: `${of.month.paid}-01`, paidWith: 'CASH' }),
        ],
      },
    ],
    removePaymentAction: { send: (of) => [of.payment.check] },
    saveRefundAction: [
      {
        send: (of) => [
          of.payment.card,
          null,
          form({ way: 'online', amount: '10', key: 'c'.repeat(24) }),
        ],
      },
      {
        send: (of) => [
          of.payment.check,
          null,
          form({ ...{ amount: '10', date: of.day.today }, paidWith: 'CASH', key: 'd'.repeat(24) }),
        ],
      },
      {
        send: (of) => [
          of.payment.check,
          of.refund,
          form({ amount: '5', date: of.day.today, paidWith: 'CASH' }),
        ],
      },
    ],
    removeRefundAction: { send: (of) => [of.refund] },
    // What their lease asks for a returned payment, in cents.
    returnFeeAction: { send: (of) => [of.payment.check], tells: /^\d{4}$/ },
    saveReturnAction: {
      send: (of) => [of.payment.check, form({ date: of.day.today, fee: '35' })],
    },
    undoReturnAction: { send: (of) => [of.payment.bounced] },
    leasesToMoveToAction: { send: (of) => [of.payment.check] },
    movePaymentAction: [
      {
        send: (of) => [of.payment.check, form({ leaseId: of.lease.neighbor })],
        tells: /"adds":/,
      },
      {
        send: (of) => [
          of.payment.check,
          form({ leaseId: of.lease.neighbor, addsFrom: of.month.paid }),
        ],
      },
    ],
    savePaymentNoteAction: { send: (of) => [of.payment.card, form({ note: 'Plain note' })] },
    settlePaymentAction: { send: (of) => [of.payment.bank, true] },
    saveChargeAction: [
      {
        send: (of) => [
          of.charge.extra,
          form({ amount: '20', reason: 'Agreed', was: of.charge.was }),
        ],
      },
      // Rent that is still to come has no charge of its own yet.
      { send: (of) => [of.charge.ahead, form({ amount: '20', was: of.charge.aheadWas })] },
      {
        send: (of) => [
          null,
          form({
            ...{ leaseId: of.lease.signed, kind: 'OTHER', description: 'New key' },
            ...{ amount: '20', date: of.day.today, key: 'c'.repeat(24) },
          }),
        ],
      },
    ],
    endChargeAction: [
      { send: (of) => [of.charge.extra, { was: of.charge.was, reason: 'Agreed' }] },
      { send: (of) => [of.charge.ahead, { was: of.charge.aheadWas, reason: '' }] },
    ],
    saveExtraAction: [
      {
        send: (of) => [null, form({ ...storage, leaseId: of.lease.signed, confirmed: 'yes' })],
      },
      // Until somebody has seen it, the answer is what it does to what they owe.
      {
        send: (of) => [null, form({ ...storage, leaseId: of.lease.signed })],
        tells: /"owed":/,
      },
      {
        send: (of) => [
          of.monthly.id,
          form({ ...storage, leaseId: of.lease.signed, was: of.monthly.was, confirmed: 'yes' }),
        ],
      },
    ],
    removeExtraAction: {
      send: (of) => [of.monthly.id, form({ leaseId: of.lease.signed, was: of.monthly.was })],
    },
    extraChoicesAction: { send: (of) => [of.lease.signed], tells: /"months":/ },
    applyLateFeeAction: {
      send: (of) => [form({ leaseId: of.lease.signed, month: of.month.late })],
    },
    savePayoutAction: [
      {
        send: (of) => [
          null,
          form({
            ...{ ...payout, propertyId: of.property.court, month: of.month.paid },
            ...{ date: of.day.today, key: 'b'.repeat(24) },
          }),
        ],
      },
      {
        send: (of) => [
          of.payout,
          form({
            ...{ ...payout, propertyId: of.property.house, month: of.month.paid },
            date: of.day.today,
          }),
        ],
      },
    ],
    removePayoutAction: { send: (of) => [of.payout] },
    setLeaseLateFeesAction: { send: (of) => [of.lease.signed, false] },
    setLeaseOnlineAction: { send: (of) => [of.lease.signed, false] },
    stopAutopayAction: { send: (of) => [of.tenant.tess, of.unit.signed] },
    runPayoutsAction: [
      { send: (of) => [form({ month: of.month.paid, propertyId: of.property.court })] },
      { send: (of) => [form({ month: of.month.paid })] },
    ],
  }),
  suite('payments/settings', () => import('@/app/(manager)/payments/settings/actions'), [], {
    setOnlineAction: { send: () => [false] },
    setCardsAction: { send: () => [false] },
    setCardFeeAction: { send: () => [false] },
    setLateFeesAction: { send: () => [false] },
  }),
  suite('returns', () => import('@/app/(manager)/returns/actions'), ['books'], {
    saveExpenseAction: [
      {
        send: (of) => [
          null,
          form({ ...expense, propertyId: of.property.court, occurredOn: of.day.today }),
        ],
      },
      {
        send: (of) => [
          of.expense,
          form({ ...expense, propertyId: of.property.house, occurredOn: of.day.today }),
        ],
      },
      {
        send: (of) => [
          of.expense,
          form({
            ...{ ...expense, everyMonths: '1' },
            ...{ propertyId: of.property.house, occurredOn: `${of.month.paid}-01` },
          }),
        ],
      },
      ...[() => null, (of: Office) => of.expense].map((id) => ({
        send: (of: Office): [string | null, FormData] => [
          id(of),
          form({
            ...{ ...expense, propertyId: of.property.court, unitId: of.unit.vacant },
            occurredOn: of.day.today,
          }),
        ],
      })),
    ],
    removeExpenseAction: { send: (of) => [of.expense] },
    saveRepeatingAction: [
      {
        send: (of) => [
          of.repeating,
          form({
            ...{ ...expense, everyMonths: '1' },
            ...{ propertyId: of.property.house, nextOn: of.day.today },
          }),
        ],
      },
      {
        send: (of) => [
          of.repeating,
          form({
            ...{ ...expense, everyMonths: '1', nextOn: of.day.today },
            ...{ propertyId: of.property.court, unitId: of.unit.vacant },
          }),
        ],
      },
    ],
    stopRepeatingAction: { send: (of) => [of.repeating] },
    saveIncomeAction: [
      {
        send: (of) => [
          null,
          form({ ...income, propertyId: of.property.court, receivedOn: of.day.today }),
        ],
      },
      {
        send: (of) => [
          of.income,
          form({ ...income, propertyId: of.property.house, receivedOn: of.day.today }),
        ],
      },
      {
        send: (of) => [
          of.income,
          form({
            ...{ ...income, everyMonths: '1' },
            ...{ propertyId: of.property.house, receivedOn: `${of.month.paid}-01` },
          }),
        ],
      },
      ...[() => null, (of: Office) => of.income].map((id) => ({
        send: (of: Office): [string | null, FormData] => [
          id(of),
          form({
            ...{ ...income, propertyId: of.property.court, unitId: of.unit.vacant },
            receivedOn: of.day.today,
          }),
        ],
      })),
    ],
    removeIncomeAction: { send: (of) => [of.income] },
    saveRepeatingIncomeAction: [
      {
        send: (of) => [
          of.incomeBack,
          form({
            ...{ ...income, everyMonths: '1' },
            ...{ propertyId: of.property.house, nextOn: of.day.today },
          }),
        ],
      },
      {
        send: (of) => [
          of.incomeBack,
          form({
            ...{ ...income, everyMonths: '1', nextOn: of.day.today },
            ...{ propertyId: of.property.court, unitId: of.unit.vacant },
          }),
        ],
      },
    ],
    stopRepeatingIncomeAction: { send: (of) => [of.incomeBack] },
    saveMortgageAction: [
      {
        send: (of) => [
          null,
          form({ ...loan, propertyId: of.property.house, firstPaymentOn: of.day.today }),
        ],
      },
      {
        send: (of) => [
          of.mortgage,
          form({ ...loan, propertyId: of.property.court, firstPaymentOn: of.day.today }),
        ],
      },
    ],
    removeMortgageAction: { send: (of) => [of.mortgage] },
    saveValueAction: [
      { send: (of) => [null, form({ ...worth, propertyId: of.property.house })] },
      { send: (of) => [of.value, form({ ...worth, propertyId: of.property.court })] },
    ],
    removeValueAction: { send: (of) => [of.value] },
  }),
  suite('taxes', () => import('@/app/(manager)/taxes/actions'), ['books'], {
    loadTaxesAction: { send: () => [] },
    saveInterestAction: {
      send: (of) => [
        of.property.court,
        form({ year: of.month.paid.slice(0, 4), [interestField(of.mortgage)]: '8,100.00' }),
      ],
    },
    saveBuildingAction: {
      send: (of) => [
        of.property.court,
        form({ buildingValue: '240,000', rentedSince: '2020-03-01' }),
      ],
    },
  }),
  suite('roi-analysis', () => import('@/app/(manager)/roi-analysis/actions'), ['books'], {
    loadRoiDraftAction: { send: (of) => [of.property.court] },
    loadSavedRoiAnalysisAction: { send: (of) => [of.property.court] },
    loadActualReturnsAction: {
      send: (of) => [
        { propertyId: of.property.court, from: `${of.month.paid}-01`, to: of.day.today },
      ],
    },
    saveRoiAnalysisAction: {
      send: (of) => [
        {
          propertyId: of.property.court,
          expectedRevision: 1,
          status: 'DRAFT',
          payload: payload(of.property.court),
        },
      ],
    },
    deleteRoiAnalysisAction: {
      send: (of) => [{ propertyId: of.property.court, expectedRevision: 1 }],
    },
  }),
  suite('rent-comps', () => import('@/app/(manager)/rent-comps/actions'), ['leasing'], {
    applyRentAction: {
      send: (of) => [
        { ok: false, outcome: 'rejected', message: '' },
        form({ unitId: of.unit.vacant, rent: '1600' }),
      ],
    },
    // It only forgets what was looked up.
    refreshCompsAction: { works: [], send: (of) => [form({ unitId: of.unit.vacant })] },
  }),
]);
