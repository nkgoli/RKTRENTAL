import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  record: vi.fn(),
  change: vi.fn(),
  remove: vi.fn(),
  settle: vi.fn(),
  addCharge: vi.fn(),
  changeCharge: vi.fn(),
  endCharge: vi.fn(),
  note: vi.fn(),
  refund: vi.fn(),
  recordRefund: vi.fn(),
  changeRefund: vi.fn(),
  removeRefund: vi.fn(),
  feeOf: vi.fn(),
  returned: vi.fn(),
  undoReturned: vi.fn(),
  leasesTo: vi.fn(),
  move: vi.fn(),
  fee: vi.fn(),
  payout: vi.fn(),
  recordPayout: vi.fn(),
  changePayout: vi.fn(),
  removePayout: vi.fn(),
}));
vi.mock('@/lib/auth/access', () => ({ requireArea: mocks.session }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(url);
  },
}));
vi.mock('@/lib/ledger', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ledger')>()),
  refundPayment: mocks.refund,
  applyLateFee: mocks.fee,
  runOwnerPayouts: mocks.payout,
}));
vi.mock('@/lib/ledger/received', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ledger/received')>()),
  recordReceived: mocks.record,
  changeReceived: mocks.change,
  removeReceived: mocks.remove,
  noteOnPayment: mocks.note,
}));
vi.mock('@/lib/ledger/refunds-by-hand', () => ({
  recordRefund: mocks.recordRefund,
  changeRefund: mocks.changeRefund,
  removeRefund: mocks.removeRefund,
}));
vi.mock('@/lib/ledger/returned', () => ({
  returnFeeOf: mocks.feeOf,
  markReturned: mocks.returned,
  undoReturned: mocks.undoReturned,
}));
vi.mock('@/lib/ledger/moved', () => ({
  leasesToMoveTo: mocks.leasesTo,
  movePayment: mocks.move,
}));
vi.mock('@/lib/ledger/unanswered', () => ({ settleUnanswered: mocks.settle }));
vi.mock('@/lib/ledger/payouts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ledger/payouts')>()),
  recordPayout: mocks.recordPayout,
  changePayout: mocks.changePayout,
  removePayout: mocks.removePayout,
}));
vi.mock('@/lib/ledger/charges', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ledger/charges')>()),
  addCharge: mocks.addCharge,
  changeCharge: mocks.changeCharge,
  endCharge: mocks.endCharge,
}));
import {
  applyLateFeeAction,
  endChargeAction,
  leasesToMoveToAction,
  movePaymentAction,
  removePaymentAction,
  removePayoutAction,
  removeRefundAction,
  returnFeeAction,
  runPayoutsAction,
  saveChargeAction,
  savePaymentAction,
  savePaymentNoteAction,
  savePayoutAction,
  saveRefundAction,
  saveReturnAction,
  settlePaymentAction,
  undoReturnAction,
} from '@/app/(manager)/payments/actions';
import { ChargeChangeError } from '@/lib/ledger/charges';
import { PayoutError } from '@/lib/ledger/payouts';
import { PaymentInputError } from '@/lib/ledger/received';

const session = { organizationId: 'isolated-test', name: 'Jordan Mills', role: 'MANAGER' };
const form = () => {
  const data = new FormData();
  Object.entries({
    leaseId: 'lease-1',
    paymentId: 'payment-1',
    month: '2026-09',
    filter: 'late',
    propertyId: 'property-1',
    unitId: 'unit-1',
  }).forEach(([key, value]) => data.set(key, value));
  return data;
};
beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue(session);
});

describe('a charge that is changed', () => {
  const entered = (amount: string, more: Record<string, string> = {}) => {
    const data = new FormData();
    const all = { amount, reason: 'Late start', was: 'as it was', ...more };
    for (const [name, value] of Object.entries(all)) data.set(name, value);
    return data;
  };
  const seen = { was: 'as it was', reason: ' Late start ' };

  it('is saved with what the manager saw, for their own organization', async () => {
    const data = entered('1,700', { payBy: '2026-12-15' });
    expect(await saveChargeAction('charge-1', data)).toEqual({ saved: true });
    expect(mocks.changeCharge).toHaveBeenCalledExactlyOnceWith(session, 'charge-1', {
      amountCents: 170_000,
      reason: 'Late start',
      was: 'as it was',
      own: null,
      payBy: new Date('2026-12-15'),
    });
    expect(await endChargeAction('charge-1', seen)).toEqual({});
    expect(mocks.endCharge).toHaveBeenCalledExactlyOnceWith(session, 'charge-1', {
      reason: 'Late start',
      was: 'as it was',
    });
    expect(mocks.addCharge).not.toHaveBeenCalled();
  });

  it('is added once for each opening of the form', async () => {
    const own = { kind: 'OTHER', description: ' Pet fee ', date: '2026-12-10' };
    const key = 'a'.repeat(24);
    const data = entered('150', { ...own, leaseId: 'lease-1', key });
    expect(await saveChargeAction(null, data)).toEqual({ saved: true });
    expect(mocks.addCharge).toHaveBeenCalledExactlyOnceWith(
      session,
      { leaseId: 'lease-1', key },
      {
        kind: 'OTHER',
        description: 'Pet fee',
        dueDate: new Date('2026-12-10'),
        amountCents: 15_000,
      },
    );
    // What isn't a key of ours doesn't become the id of a charge.
    await saveChargeAction(null, entered('150', { ...own, leaseId: 'lease-1', key: 'charge-1' }));
    expect(mocks.addCharge.mock.lastCall![1].key).toMatch(/^[0-9a-f-]{36}$/);
    expect(await saveChargeAction(null, entered('0'))).toEqual({
      problems: {
        leaseId: 'Choose a lease.',
        kind: 'Choose a type.',
        date: 'Enter the day it is due.',
        amount: 'Enter an amount, like 150.00.',
      },
    });
    expect(await saveChargeAction(null, entered('5', own))).toEqual({
      problems: { leaseId: 'Choose a lease.' },
    });
    expect(mocks.addCharge).toHaveBeenCalledTimes(2);
    expect(mocks.changeCharge).not.toHaveBeenCalled();
  });

  it('says what is wrong, and hides nothing else', async () => {
    expect(await saveChargeAction('charge-1', entered('free'))).toEqual({
      problems: { amount: 'Enter an amount, like 1,850.00.' },
    });
    expect(mocks.changeCharge).not.toHaveBeenCalled();
    mocks.changeCharge.mockRejectedValueOnce(new ChargeChangeError('It has changed.'));
    expect(await saveChargeAction('charge-1', entered('0'))).toEqual({
      problems: {},
      message: 'It has changed.',
    });
    // Beside the field that it is about.
    mocks.changeCharge.mockRejectedValueOnce(new ChargeChangeError('Too early.', 'payBy'));
    expect(await saveChargeAction('charge-1', entered('0'))).toEqual({
      problems: { payBy: 'Too early.' },
    });
    mocks.changeCharge.mockRejectedValueOnce(new Error('Connection lost'));
    await expect(saveChargeAction('charge-1', entered('0'))).rejects.toThrow('Connection lost');
    expect(await endChargeAction('charge-1', { ...seen, reason: 'r'.repeat(501) })).toEqual({
      message: 'Use up to 500 characters.',
    });
    expect(mocks.endCharge).not.toHaveBeenCalled();
    mocks.endCharge.mockRejectedValueOnce(new ChargeChangeError('It has changed.'));
    expect(await endChargeAction('charge-1', seen)).toEqual({ message: 'It has changed.' });
    mocks.session.mockRejectedValue(new Error('Sign in'));
    await expect(saveChargeAction('charge-1', entered('0'))).rejects.toThrow('Sign in');
    await expect(saveChargeAction(null, entered('5'))).rejects.toThrow('Sign in');
    await expect(endChargeAction('charge-1', seen)).rejects.toThrow('Sign in');
    expect(mocks.endCharge).toHaveBeenCalledOnce();
  });
});

describe('a bank payment without an answer', () => {
  it.each([
    [{ received: true, byBank: false }, 'Payment marked as received'],
    [{ received: false, byBank: false }, 'Payment marked as not received'],
    [{ received: true, byBank: true }, 'The bank says it was paid'],
    [{ received: false, byBank: true }, 'The bank sent it back'],
  ])('is settled, and by whom: %j', async (settled, result) => {
    mocks.settle.mockResolvedValue(settled);
    expect(await settlePaymentAction('payment-1', true)).toEqual({ result });
    expect(mocks.settle).toHaveBeenCalledExactlyOnceWith(session, 'payment-1', true);
  });

  it('says why it is not', async () => {
    mocks.settle.mockRejectedValueOnce(new PaymentInputError('Settled already.'));
    expect(await settlePaymentAction('payment-1', false)).toEqual({ problem: 'Settled already.' });
    mocks.settle.mockRejectedValueOnce(new Error('Connection lost'));
    await expect(settlePaymentAction('payment-1', false)).rejects.toThrow('Connection lost');
  });
});

describe('money that came in outside the app', () => {
  const key = '0123456789abcdef01234567';
  const received = (change: Record<string, string> = {}) => {
    const data = new FormData();
    Object.entries({
      leaseId: 'lease-1',
      amount: '$1,850.00',
      date: '2026-10-03',
      paidWith: 'CHECK',
      checkNumber: '1042',
      note: '',
      key,
      // Whoever fills in the form does not get to say whose organization it is.
      organizationId: 'somebody-else',
      ...change,
    }).forEach(([name, value]) => data.set(name, value));
    return data;
  };
  const input = {
    amountCents: 185_000,
    paidAt: new Date('2026-10-03T00:00:00.000Z'),
    paidWith: 'CHECK',
    checkNumber: '1042',
    note: null,
    addsFrom: undefined,
  };

  it('is for managers only', async () => {
    mocks.session.mockRejectedValue(new Error('NEXT_REDIRECT'));
    for (const run of [
      () => savePaymentAction(null, received()),
      () => savePaymentAction('payment-1', received()),
      () => removePaymentAction('payment-1'),
    ])
      await expect(run()).rejects.toThrow('NEXT_REDIRECT');
    for (const write of [mocks.record, mocks.change, mocks.remove])
      expect(write).not.toHaveBeenCalled();
  });

  it('is recorded, or put right where it was recorded before', async () => {
    mocks.record.mockResolvedValue({ paymentId: 'payment-1', duplicate: false });
    expect(await savePaymentAction(null, received())).toEqual({ saved: true });
    expect(mocks.record).toHaveBeenCalledExactlyOnceWith(
      'isolated-test',
      { leaseId: 'lease-1', key },
      input,
      { now: expect.any(Date) },
    );
    // Whatever else the browser sends as a key is not kept.
    await savePaymentAction(null, received({ key: '../x' }));
    expect(mocks.record.mock.lastCall![1].key).toMatch(/^[0-9a-f-]{36}$/);

    mocks.record.mockClear();
    mocks.change.mockResolvedValue({ paymentId: 'payment-1', duplicate: false });
    expect(await savePaymentAction('payment-1', received({ leaseId: '' }))).toEqual({
      saved: true,
    });
    expect(mocks.change).toHaveBeenCalledExactlyOnceWith(session, 'payment-1', input, {
      now: expect.any(Date),
    });
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it('asks before it adds rent', async () => {
    const adds = { from: '2026-08', until: '2026-09', cents: 370_000 };
    mocks.record.mockResolvedValue({ adds });
    expect(await savePaymentAction(null, received())).toEqual({ adds });
    await savePaymentAction(null, received({ addsFrom: '2026-08' }));
    expect(mocks.record.mock.lastCall![2]).toMatchObject({ addsFrom: '2026-08' });
  });

  it('says every field that is wrong at once', async () => {
    expect(
      await savePaymentAction(null, received({ leaseId: '', amount: '0', paidWith: '' })),
    ).toEqual({
      problems: {
        leaseId: 'Choose a lease.',
        amount: 'Enter an amount, like 1,850.00.',
        paidWith: 'Choose how it was paid.',
      },
    });
    expect(await savePaymentAction(null, received({ leaseId: '' }))).toEqual({
      problems: { leaseId: 'Choose a lease.' },
    });
    expect(mocks.record).not.toHaveBeenCalled();

    mocks.record.mockRejectedValueOnce(new PaymentInputError('Nothing is owed.', 'leaseId'));
    expect(await savePaymentAction(null, received())).toEqual({
      problems: { leaseId: 'Nothing is owed.' },
    });
    mocks.change.mockRejectedValueOnce(new PaymentInputError('It is gone.'));
    expect(await savePaymentAction('payment-1', received())).toEqual({
      problems: {},
      message: 'It is gone.',
    });
    mocks.record.mockRejectedValueOnce(new Error('connection lost'));
    await expect(savePaymentAction(null, received())).rejects.toThrow('connection lost');
  });

  it('is taken off, or stays with a reason', async () => {
    expect(await removePaymentAction('payment-1')).toEqual({});
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith(session, 'payment-1');
    mocks.remove.mockRejectedValueOnce(new PaymentInputError('It is gone.'));
    expect(await removePaymentAction('payment-1')).toEqual({ message: 'It is gone.' });
    mocks.remove.mockRejectedValueOnce(new Error('connection lost'));
    await expect(removePaymentAction('payment-1')).rejects.toThrow('connection lost');
  });
});

describe('a payout made outside the app', () => {
  const key = '0123456789abcdef01234567';
  const made = (change: Record<string, string> = {}) => {
    const data = new FormData();
    Object.entries({
      ...{ propertyId: 'property-1', month: '2026-10', date: '2026-10-08' },
      ...{ amount: '1,700', kept: '150', paidWith: 'CHECK', checkNumber: '7', note: '', key },
      organizationId: 'somebody-else',
      ...change,
    }).forEach(([name, value]) => data.set(name, value));
    return data;
  };
  const input = {
    ...{ propertyId: 'property-1', month: '2026-10', sentOn: new Date('2026-10-08T00:00:00.000Z') },
    ...{ amountCents: 170_000, keptCents: 15_000 },
    ...{ paidWith: 'CHECK', checkNumber: '7', note: null },
  };

  it('is for managers only', async () => {
    mocks.session.mockRejectedValue(new Error('NEXT_REDIRECT'));
    for (const run of [
      () => savePayoutAction(null, made()),
      () => savePayoutAction('payout-1', made()),
      () => removePayoutAction('payout-1'),
    ])
      await expect(run()).rejects.toThrow('NEXT_REDIRECT');
    for (const write of [mocks.recordPayout, mocks.changePayout, mocks.removePayout])
      expect(write).not.toHaveBeenCalled();
  });

  it('is recorded, put right or taken off for their own organization', async () => {
    expect(await savePayoutAction(null, made())).toEqual({ saved: true });
    expect(mocks.recordPayout).toHaveBeenCalledExactlyOnceWith('isolated-test', key, input);
    await savePayoutAction(null, made({ key: '../x' }));
    expect(mocks.recordPayout.mock.lastCall![1]).toMatch(/^[0-9a-f-]{36}$/);
    expect(mocks.changePayout).not.toHaveBeenCalled();

    expect(await savePayoutAction('payout-1', made())).toEqual({ saved: true });
    expect(mocks.changePayout).toHaveBeenCalledExactlyOnceWith('isolated-test', 'payout-1', input);
    expect(mocks.recordPayout).toHaveBeenCalledTimes(2);

    await removePayoutAction('payout-1');
    expect(mocks.removePayout).toHaveBeenCalledExactlyOnceWith('isolated-test', 'payout-1');
  });

  it('says what is wrong, and hides nothing else', async () => {
    expect(await savePayoutAction(null, made({ propertyId: '', amount: '' }))).toEqual({
      problems: { propertyId: 'Choose a property.', amount: 'Enter an amount, like 1,850.00.' },
    });
    expect(mocks.recordPayout).not.toHaveBeenCalled();
    mocks.changePayout.mockRejectedValueOnce(new PayoutError('This payout was removed.'));
    expect(await savePayoutAction('payout-1', made())).toEqual({
      problems: {},
      message: 'This payout was removed.',
    });
    mocks.recordPayout.mockRejectedValueOnce(new Error('connection lost'));
    await expect(savePayoutAction(null, made())).rejects.toThrow('connection lost');
  });
});

describe('what becomes of a payment later', () => {
  const key = 'fedcba9876543210fedcba98';
  const at = { now: expect.any(Date) };
  const filled = (fields: Record<string, string>) => {
    const data = new FormData();
    for (const [name, value] of Object.entries({ key, ...fields })) data.set(name, value);
    return data;
  };
  const cash = { amount: '50', date: '2026-10-10', paidWith: 'CASH', note: ' Paid twice ' };
  const given = {
    ...{ amountCents: 5_000, refundedOn: new Date('2026-10-10T00:00:00.000Z') },
    ...{ paidWith: 'CASH', checkNumber: null, note: 'Paid twice' },
  };

  it('is for managers only', async () => {
    mocks.session.mockRejectedValue(new Error('NEXT_REDIRECT'));
    for (const run of [
      () => saveRefundAction('payment-1', null, filled({ way: 'online', amount: '50' })),
      () => saveRefundAction('payment-1', null, filled(cash)),
      () => saveRefundAction('payment-1', 'refund-1', filled(cash)),
      () => removeRefundAction('refund-1'),
      () => returnFeeAction('payment-1'),
      () => saveReturnAction('payment-1', filled({ date: '2026-10-10' })),
      () => undoReturnAction('payment-1'),
      () => leasesToMoveToAction('payment-1'),
      () => movePaymentAction('payment-1', filled({ leaseId: 'lease-2' })),
      () => savePaymentNoteAction('payment-1', filled({ note: 'For October' })),
    ])
      await expect(run()).rejects.toThrow('NEXT_REDIRECT');
    for (const [name, mock] of Object.entries(mocks))
      if (name !== 'session') expect(mock, name).not.toHaveBeenCalled();
  });

  it('goes back the way it came when that is asked for', async () => {
    const online = filled({ way: 'online', amount: '$50' });
    expect(await saveRefundAction('payment-1', null, online)).toEqual({ saved: true });
    expect(mocks.refund).toHaveBeenCalledExactlyOnceWith(
      {
        ...{ organizationId: 'isolated-test', paymentId: 'payment-1' },
        ...{ amountCents: 5_000, idempotencyKey: key },
      },
      at,
    );
    // The provider never hears what isn't a key of the form.
    await saveRefundAction('payment-1', null, filled({ way: 'online', amount: '50', key: '../x' }));
    expect(mocks.refund.mock.lastCall![0].idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(
      await saveRefundAction('payment-1', null, filled({ way: 'online', amount: '0' })),
    ).toEqual({ problems: { amount: 'Enter an amount, like 50.00.' } });
    expect(mocks.refund).toHaveBeenCalledTimes(2);
    expect(mocks.recordRefund).not.toHaveBeenCalled();
  });

  it('goes back by hand, and is put right or taken off again', async () => {
    expect(await saveRefundAction('payment-1', null, filled(cash))).toEqual({ saved: true });
    const outside = filled({ ...cash, way: 'outside' });
    expect(await saveRefundAction('payment-1', null, outside)).toEqual({ saved: true });
    for (const call of mocks.recordRefund.mock.calls)
      expect(call).toEqual(['isolated-test', { paymentId: 'payment-1', key }, given, at]);
    // One that is there already is never sent again, whatever the browser asks for.
    const changed = filled({ ...cash, way: 'online' });
    expect(await saveRefundAction('payment-1', 'refund-1', changed)).toEqual({ saved: true });
    expect(mocks.changeRefund).toHaveBeenCalledExactlyOnceWith(session, 'refund-1', given, at);
    expect(mocks.refund).not.toHaveBeenCalled();
    expect(mocks.recordRefund).toHaveBeenCalledTimes(2);

    expect(await removeRefundAction('refund-1')).toEqual({});
    expect(mocks.removeRefund).toHaveBeenCalledExactlyOnceWith(session, 'refund-1');
    expect(
      await saveRefundAction('payment-1', null, filled({ amount: '', date: '', paidWith: '' })),
    ).toEqual({
      problems: {
        amount: 'Enter an amount, like 50.00.',
        date: 'Enter the date it went back.',
        paidWith: 'Choose how it was paid.',
      },
    });
  });

  it('comes back from the bank, with a fee or without one', async () => {
    mocks.feeOf.mockResolvedValue(3_500);
    expect(await returnFeeAction('payment-1')).toBe(3_500);
    expect(mocks.feeOf).toHaveBeenCalledExactlyOnceWith('isolated-test', 'payment-1');
    const [on, returnedOn] = ['2026-10-10', given.refundedOn];
    for (const [fee, feeCents] of [
      ['35', 3_500],
      ['', 0],
    ] as const) {
      expect(await saveReturnAction('payment-1', filled({ date: on, fee }))).toEqual({
        saved: true,
      });
      const input = { returnedOn, feeCents };
      expect(mocks.returned).toHaveBeenLastCalledWith(session, 'payment-1', input, at);
    }
    expect(await saveReturnAction('payment-1', filled({ date: '', fee: 'x' }))).toEqual({
      problems: { date: 'Enter the date it came back.', fee: 'Enter an amount, like 35.00.' },
    });
    expect(mocks.returned).toHaveBeenCalledTimes(2);
    expect(await undoReturnAction('payment-1')).toEqual({});
    expect(mocks.undoReturned).toHaveBeenCalledExactlyOnceWith(session, 'payment-1');
  });

  it('goes to another lease, once what that adds is agreed to', async () => {
    const leases = [{ id: 'lease-2', label: 'Omar Owes', active: true }];
    mocks.leasesTo.mockResolvedValue(leases);
    expect(await leasesToMoveToAction('payment-1')).toEqual(leases);
    expect(mocks.leasesTo).toHaveBeenCalledExactlyOnceWith('isolated-test', 'payment-1');
    const adds = { from: '2026-08', until: '2026-09', cents: 370_000 };
    mocks.move.mockResolvedValueOnce({ adds }).mockResolvedValueOnce({ moved: true });
    const to = filled({ leaseId: 'lease-2' });
    expect(await movePaymentAction('payment-1', to)).toEqual({ adds });
    to.set('addsFrom', '2026-08');
    expect(await movePaymentAction('payment-1', to)).toEqual({ saved: true });
    expect(mocks.move.mock.calls.map(([, , where]) => where)).toEqual([
      { leaseId: 'lease-2', addsFrom: undefined },
      { leaseId: 'lease-2', addsFrom: '2026-08' },
    ]);
    // There is no day in that form, so whatever is wrong with it is said beside the lease.
    const early = new PaymentInputError('This is before the lease.', 'date');
    mocks.move.mockRejectedValueOnce(early);
    expect(await movePaymentAction('payment-1', to)).toEqual({
      problems: { leaseId: 'This is before the lease.' },
    });
  });

  it('gets a note', async () => {
    const data = filled({ note: ' For October ' });
    expect(await savePaymentNoteAction('payment-1', data)).toEqual({ saved: true });
    expect(mocks.note).toHaveBeenCalledExactlyOnceWith('isolated-test', 'payment-1', 'For October');
    expect(await savePaymentNoteAction('payment-1', filled({ note: 'x'.repeat(501) }))).toEqual({
      problems: { note: 'Use up to 500 characters.' },
    });
    expect(mocks.note).toHaveBeenCalledOnce();
  });

  it('says why it can’t be, and hides nothing else', async () => {
    const changed = new PaymentInputError('This payment has changed. Reload the page.');
    const lost = new Error('Connection lost');
    const day = '2026-10-10';
    for (const [write, run] of [
      [mocks.refund, () => saveRefundAction('p', null, filled({ way: 'online', amount: '5' }))],
      [mocks.recordRefund, () => saveRefundAction('p', null, filled(cash))],
      [mocks.changeRefund, () => saveRefundAction('p', 'r', filled(cash))],
      [mocks.returned, () => saveReturnAction('p', filled({ date: day }))],
      [mocks.move, () => movePaymentAction('p', filled({ leaseId: 'lease-2' }))],
      [mocks.note, () => savePaymentNoteAction('p', filled({ note: '' }))],
    ] as const) {
      write.mockRejectedValueOnce(changed);
      expect(await run()).toEqual({ problems: {}, message: changed.message });
      write.mockRejectedValueOnce(lost);
      await expect(run()).rejects.toThrow('Connection lost');
    }
    for (const [end, run] of [
      [mocks.removeRefund, () => removeRefundAction('r')],
      [mocks.undoReturned, () => undoReturnAction('p')],
    ] as const) {
      end.mockRejectedValueOnce(changed);
      expect(await run()).toEqual({ message: changed.message });
      end.mockRejectedValueOnce(lost);
      await expect(run()).rejects.toThrow('Connection lost');
    }
    const field = new PaymentInputError('There is only $5.00 of it left.', 'amount');
    mocks.recordRefund.mockRejectedValueOnce(field);
    expect(await saveRefundAction('p', null, filled(cash))).toEqual({
      problems: { amount: 'There is only $5.00 of it left.' },
    });
  });
});

describe('payment return context', () => {
  it('preserves context after late fee decisions', async () => {
    mocks.fee.mockResolvedValue({ eligible: false, reason: 'in-grace' });
    await expect(applyLateFeeAction(form())).rejects.toThrow(
      'notice=fee-in-grace&month=2026-09&propertyId=property-1&unitId=unit-1&filter=late',
    );
    mocks.fee.mockRejectedValue(new Error('Lease not found'));
    await expect(applyLateFeeAction(form())).rejects.toThrow('notice=fee-failed&month=2026-09');
  });
  it('pays out only the property whose amount was confirmed', async () => {
    mocks.payout.mockResolvedValue({ sent: 1, totalCents: 10000 });
    await expect(runPayoutsAction(form())).rejects.toThrow('notice=payouts-sent');
    expect(mocks.payout).toHaveBeenLastCalledWith('isolated-test', '2026-09', {
      propertyId: 'property-1',
    });
    const all = form();
    all.delete('propertyId');
    await expect(runPayoutsAction(all)).rejects.toThrow('notice=payouts-sent');
    expect(mocks.payout).toHaveBeenLastCalledWith('isolated-test', '2026-09', {
      propertyId: undefined,
    });
  });
});
