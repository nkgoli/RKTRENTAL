import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  record: vi.fn(),
  change: vi.fn(),
  remove: vi.fn(),
  settle: vi.fn(),
  changeCharge: vi.fn(),
  removeCharge: vi.fn(),
  refund: vi.fn(),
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
  changeCharge: mocks.changeCharge,
  removeCharge: mocks.removeCharge,
}));
import {
  applyLateFeeAction,
  refundPaymentAction,
  removeChargeAction,
  removePaymentAction,
  removePayoutAction,
  runPayoutsAction,
  saveChargeAction,
  savePaymentAction,
  savePayoutAction,
  settlePaymentAction,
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
  const entered = (amount: string) => {
    const data = new FormData();
    for (const [name, value] of Object.entries({ amount, reason: 'Late start', was: '185000' }))
      data.set(name, value);
    return data;
  };

  it('is saved with what the manager saw, for their own organization', async () => {
    expect(await saveChargeAction('charge-1', entered('1,700'))).toEqual({ saved: true });
    expect(mocks.changeCharge).toHaveBeenCalledExactlyOnceWith(session, 'charge-1', {
      amountCents: 170_000,
      reason: 'Late start',
      was: 185_000,
    });
    expect(await removeChargeAction('charge-1', entered('0'))).toEqual({ saved: true });
    expect(mocks.removeCharge).toHaveBeenCalledExactlyOnceWith(session, 'charge-1', {
      reason: 'Late start',
      was: 185_000,
    });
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
    mocks.changeCharge.mockRejectedValueOnce(new Error('Connection lost'));
    await expect(saveChargeAction('charge-1', entered('0'))).rejects.toThrow('Connection lost');
    mocks.session.mockRejectedValue(new Error('Sign in'));
    await expect(saveChargeAction('charge-1', entered('0'))).rejects.toThrow('Sign in');
    await expect(removeChargeAction('charge-1', entered('0'))).rejects.toThrow('Sign in');
    expect(mocks.removeCharge).not.toHaveBeenCalled();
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

describe('payment return context', () => {
  it('preserves context after refunds and late fee decisions', async () => {
    mocks.refund.mockResolvedValue({ duplicate: true });
    await expect(refundPaymentAction(form())).rejects.toThrow(
      'notice=refund-duplicate&month=2026-09&propertyId=property-1&unitId=unit-1&filter=late',
    );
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
