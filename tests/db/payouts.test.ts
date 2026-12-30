import type { PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';
import { connect } from '@/lib/db/connect';
import { loadPaymentsOverview, runOwnerPayouts, unsentPayouts } from '@/lib/ledger';
import type { PayoutInput } from '@/lib/ledger/payment-input';
import {
  changePayout,
  recordPayout,
  removePayout,
  sentPayouts,
  type SentPayout,
} from '@/lib/ledger/payouts';
import { ownerPayouts } from '@/lib/ledger/store';
import { MockPaymentsProvider } from '@/lib/providers/mock';
import { createLandlord, d } from './landlord';
import { rolledBack } from './rolled-back';

/** What an owner got outside the app: written down, put right and taken off again. */
const now = new Date('2026-12-22T15:00:00.000Z');
const NOVEMBER = '2026-11';
const DECEMBER = '2026-12';

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')(
  'owner payouts by hand (PostgreSQL)',
  () => {
    const prisma = connect();
    afterAll(() => prisma.$disconnect());

    /** One home that brought in $1,850 in November and in December. */
    async function house(client: PrismaClient) {
      const h = await createLandlord(client, now);
      const { organizationId } = h;
      const lease = await h.lease();
      await h.pay(lease.id, '1850', '2026-11-03');
      await h.pay(lease.id, '1850', '2026-12-03');
      const { id: propertyId } = await client.property.findFirstOrThrow({
        where: { organizationId },
      });
      const fee: PayoutInput = {
        ...{ propertyId, month: DECEMBER, amountCents: 170_000, keptCents: 15_000 },
        ...{ sentOn: d('2026-12-10'), paidWith: 'CHECK', checkNumber: '1042', note: 'Less my fee' },
      };
      const input = (change: Partial<PayoutInput> = {}) => ({ ...fee, ...change });
      const record = (change: Partial<PayoutInput> = {}, key = 'key-1') =>
        recordPayout(organizationId, key, input(change), client);
      /** What is sent, kept and ready of a month. */
      const state = async (month = DECEMBER) => {
        const [plan] = await ownerPayouts(organizationId, month, client);
        return [plan.paidOutCents, plan.keptCents, plan.readyCents];
      };
      const sent = (month = DECEMBER) => sentPayouts(organizationId, month, {}, client);
      const only = async (month = DECEMBER): Promise<SentPayout> => {
        const rows = await sent(month);
        expect(rows).toHaveLength(1);
        return rows[0];
      };
      /** Paid by hand, as at a landlord whose provider can't pay owners, or else by the test provider. */
      const byHand = Object.assign(new MockPaymentsProvider(), { payout: undefined });
      const run = (month = DECEMBER, provider: MockPaymentsProvider | typeof byHand = byHand) =>
        runOwnerPayouts(organizationId, month, {
          client,
          provider: provider as MockPaymentsProvider,
        });
      return { ...h, propertyId, lease, input, record, state, sent, only, run };
    }

    it('keep the amount, what was held back, the day and the way', async () => {
      await rolledBack(prisma, async (client) => {
        const { organizationId, propertyId, record, state, only } = await house(client);
        expect(await state()).toEqual([0, 0, 185_000]);
        await record();
        expect(await only()).toEqual({
          ...{ id: expect.any(String), propertyId, propertyName: 'Maple Court', month: DECEMBER },
          ...{ amountCents: 170_000, keptCents: 15_000, sentOn: '2026-12-10' },
          ...{ paidWith: 'CHECK', checkNumber: '1042', note: 'Less my fee' },
          ...{ status: 'paid', byHand: true, recordedAt: expect.any(String) },
        });
        // Nothing of December waits any more, and November isn't touched.
        expect(await state()).toEqual([170_000, 15_000, 0]);
        expect(await state(NOVEMBER)).toEqual([0, 0, 185_000]);
        const overview = await loadPaymentsOverview(organizationId, DECEMBER, now, client);
        expect(overview).toMatchObject({ payoutReadyCents: 0, sent: [{ keptCents: 15_000 }] });
      });
    });

    it('are one payout when the form is saved twice', async () => {
      await rolledBack(prisma, async (client) => {
        const { record, only, sent } = await house(client);
        await record();
        await record();
        await only();
        for (const other of [{ amountCents: 160_000 }, { keptCents: 0 }])
          await expect(record(other)).rejects.toThrow(
            'This payout is saved already. Close this to see it.',
          );
        expect(await only()).toMatchObject({ amountCents: 170_000, keptCents: 15_000 });
        // Opened once more, it is another one: a payout can go out in parts.
        await record({ amountCents: 10_000, keptCents: 0, sentOn: d('2026-12-12') }, 'key-2');
        expect((await sent()).map(({ amountCents }) => amountCents)).toEqual([10_000, 170_000]);
      });
    });

    it('can be money that was kept as a whole', async () => {
      await rolledBack(prisma, async (client) => {
        const { record, state, only } = await house(client);
        await record({
          ...{ amountCents: 0, keptCents: 185_000 },
          paidWith: null,
          checkNumber: null,
        });
        expect(await state()).toEqual([0, 185_000, 0]);
        expect(await only()).toMatchObject({ amountCents: 0, keptCents: 185_000, paidWith: null });
        // Neither sent nor kept: that is no payout, whatever a form might say.
        await expect(record({ amountCents: 0, keptCents: 0 }, 'key-2')).rejects.toThrow(
          'Payout_positive_amount',
        );
      });
    });

    it('can be put right, and moved to another month', async () => {
      await rolledBack(prisma, async (client) => {
        const { organizationId, input, record, state, only, sent } = await house(client);
        await record();
        const { id } = await only();
        const change = (to: Partial<PayoutInput>) =>
          changePayout(organizationId, id, input(to), client);
        await change({
          amountCents: 100_000,
          keptCents: 5_000,
          paidWith: 'ZELLE',
          checkNumber: null,
        });
        expect(await only()).toMatchObject({
          ...{ id, amountCents: 100_000, keptCents: 5_000 },
          ...{ paidWith: 'ZELLE', checkNumber: null },
        });
        expect(await state()).toEqual([100_000, 5_000, 80_000]);

        await change({ month: NOVEMBER, sentOn: d('2026-11-30') });
        expect(await sent()).toEqual([]);
        expect(await only(NOVEMBER)).toMatchObject({ id, month: NOVEMBER, sentOn: '2026-11-30' });
        expect([await state(NOVEMBER), await state()]).toEqual([
          [170_000, 15_000, 0],
          [0, 0, 185_000],
        ]);
      });
    });

    it('wait for the owner again once they are taken off', async () => {
      await rolledBack(prisma, async (client) => {
        const { organizationId, input, record, state, only, sent, run } = await house(client);
        await record();
        const { id } = await only();
        await removePayout(organizationId, id, client);
        expect(await sent()).toEqual([]);
        expect(await state()).toEqual([0, 0, 185_000]);
        // Somebody else had it open.
        await expect(changePayout(organizationId, id, input(), client)).rejects.toThrow(
          'This payout was removed.',
        );
        await removePayout(organizationId, id, client);
        expect(await run()).toEqual({ sent: 1, totalCents: 185_000 });
      });
    });

    it('can be put right after they were only marked as sent', async () => {
      await rolledBack(prisma, async (client) => {
        const { organizationId, input, state, only, run } = await house(client);
        expect(await run()).toEqual({ sent: 1, totalCents: 185_000 });
        const marked = await only();
        expect(marked).toMatchObject({
          ...{ amountCents: 185_000, keptCents: 0, sentOn: null },
          ...{ paidWith: null, byHand: true },
        });
        expect(await run()).toEqual({ sent: 0, totalCents: 0 });

        // It was for November. All that December brought in is there to be sent, the same amount again.
        const amounts = { amountCents: 185_000, keptCents: 0 };
        const moved = input({ ...amounts, month: NOVEMBER, sentOn: d('2026-12-01') });
        await changePayout(organizationId, marked.id, moved, client);
        expect([await state(NOVEMBER), await state()]).toEqual([
          [185_000, 0, 0],
          [0, 0, 185_000],
        ]);
        expect(await run()).toEqual({ sent: 1, totalCents: 185_000 });
        expect(await state()).toEqual([185_000, 0, 0]);

        // Taken off and marked once more, it is there once.
        await removePayout(organizationId, (await only()).id, client);
        expect(await run()).toEqual({ sent: 1, totalCents: 185_000 });
        await only();
      });
    });

    it('leave only the rest for the next payout', async () => {
      await rolledBack(prisma, async (client) => {
        const { organizationId, record, state, run, only } = await house(client);
        await record({ amountCents: 100_000 });
        expect(await run()).toEqual({ sent: 1, totalCents: 70_000 });
        expect(await state()).toEqual([170_000, 15_000, 0]);
        // The first was more than they thought it was.
        const [first] = (await sentPayouts(organizationId, DECEMBER, {}, client)).filter(
          ({ amountCents }) => amountCents === 100_000,
        );
        await removePayout(organizationId, first.id, client);
        expect(await run()).toEqual({ sent: 1, totalCents: 115_000 });
        expect(await state()).toEqual([185_000, 0, 0]);
        await expect(only()).rejects.toThrow();
      });
    });

    it('that a provider made stay as they are, and one that failed can go out again', async () => {
      await rolledBack(prisma, async (client) => {
        const { organizationId, input, state, sent, run } = await house(client);
        const provider = new MockPaymentsProvider();
        expect(await run(DECEMBER, provider)).toEqual({ sent: 1, totalCents: 185_000 });
        const [first] = await sent();
        expect(first).toMatchObject({ status: 'pending', byHand: false });
        await expect(changePayout(organizationId, first.id, input(), client)).rejects.toThrow(
          'This payout was removed.',
        );
        await removePayout(organizationId, first.id, client);
        expect(await sent()).toEqual([first]);
        expect(await run(DECEMBER, provider)).toEqual({ sent: 0, totalCents: 0 });

        await client.payout.update({ where: { id: first.id }, data: { status: 'failed' } });
        expect(await state()).toEqual([0, 0, 185_000]);
        expect(await run(DECEMBER, provider)).toEqual({ sent: 1, totalCents: 185_000 });
        expect((await sent()).map(({ status }) => status).sort()).toEqual(['failed', 'pending']);
        expect(await state()).toEqual([185_000, 0, 0]);

        // As often as it takes.
        await client.payout.update({
          where: { id: first.id },
          data: { createdAt: d('2026-12-01') },
        });
        await client.payout.updateMany({ where: { organizationId }, data: { status: 'failed' } });
        expect(await run(DECEMBER, provider)).toEqual({ sent: 1, totalCents: 185_000 });
        expect(await sent()).toHaveLength(3);
      });
    });

    it('count what was kept in the months that still have something', async () => {
      await rolledBack(prisma, async (client) => {
        const { organizationId, record } = await house(client);
        const unsent = () => unsentPayouts(organizationId, now, {}, client);
        await record({ month: NOVEMBER, amountCents: 150_000, keptCents: 15_000 });
        expect(await unsent()).toEqual([
          { month: DECEMBER, readyCents: 185_000 },
          { month: NOVEMBER, readyCents: 20_000 },
        ]);
        await record(
          { month: NOVEMBER, amountCents: 0, keptCents: 20_000, paidWith: null },
          'key-2',
        );
        expect(await unsent()).toEqual([{ month: DECEMBER, readyCents: 185_000 }]);
      });
    });

    it('have what else came in for the property that month, once it is there', async () => {
      await rolledBack(prisma, async (client) => {
        const { organizationId, propertyId, record, run } = await house(client);
        const { id: other } = await client.property.create({
          data: {
            ...{ organizationId, name: 'Elm House', type: 'SINGLE_UNIT', street: '5 Elm St' },
            ...{ city: 'Austin', state: 'TX', postalCode: '78701' },
          },
        });
        const earn = (amount: string, on: string, of = propertyId) =>
          client.otherIncome.create({
            data: {
              ...{ organizationId, propertyId: of, category: 'LAUNDRY', amount },
              receivedOn: d(on),
            },
          });
        await earn('0.01', '2026-10-31');
        await earn('40.00', '2026-11-30');
        await earn('120.50', '2026-12-01');
        await earn('9.50', '2026-12-22');
        await earn('33.00', '2026-12-02', other);
        // It is only the 22nd.
        await earn('999.00', '2026-12-23');
        const plans = async (month: string) => {
          const overview = await loadPaymentsOverview(organizationId, month, now, client);
          return overview.payouts.map(({ propertyName, readyCents }) => [propertyName, readyCents]);
        };
        expect(await plans(DECEMBER)).toEqual([
          ['Elm House', 3_300],
          ['Maple Court', 185_000 + 12_050 + 950],
        ]);
        expect(await plans(NOVEMBER)).toEqual([
          ['Elm House', 0],
          ['Maple Court', 189_000],
        ]);

        // One who was paid before is told what came in since.
        const unsent = () => unsentPayouts(organizationId, now, {}, client);
        expect(await unsent()).toEqual([]);
        await record({ month: NOVEMBER, amountCents: 185_000, keptCents: 0 });
        expect(await unsent()).toEqual([
          { month: DECEMBER, readyCents: 198_000 },
          { month: NOVEMBER, readyCents: 4_000 },
        ]);
        expect(await run(NOVEMBER)).toEqual({ sent: 1, totalCents: 4_000 });
        expect(await unsent()).toEqual([{ month: DECEMBER, readyCents: 198_000 }]);
        // Before the first payout they settled it between themselves.
        await client.payout.deleteMany({ where: { organizationId } });
        await record({ amountCents: 198_000, keptCents: 0 });
        expect(await unsent()).toEqual([]);
      });
    });

    it('are listed by the day they were sent, also of a property that is archived', async () => {
      await rolledBack(prisma, async (client) => {
        const { organizationId, propertyId, record, sent } = await house(client);
        const { id: other } = await client.property.create({
          data: {
            ...{ organizationId, name: 'Elm House', type: 'SINGLE_UNIT', street: '5 Elm St' },
            ...{ city: 'Austin', state: 'TX', postalCode: '78701' },
          },
        });
        const small = { amountCents: 1_000, keptCents: 0 };
        await record({ ...small, sentOn: d('2026-12-04') }, 'a');
        await record({ ...small, sentOn: d('2026-12-20'), propertyId: other }, 'b');
        await record({ ...small, sentOn: d('2026-12-20') }, 'c');
        const list = async () =>
          (await sent()).map(({ propertyName, sentOn }) => `${propertyName} ${sentOn!.slice(-2)}`);
        const all = ['Elm House 20', 'Maple Court 20', 'Maple Court 04'];
        expect(await list()).toEqual(all);
        await client.property.update({ where: { id: propertyId }, data: { archivedAt: now } });
        expect(await list()).toEqual(all);
        expect(await sentPayouts(organizationId, DECEMBER, { propertyId: other }, client)).toEqual([
          expect.objectContaining({ propertyName: 'Elm House' }),
        ]);
      });
    });

    it('are one landlord’s own', async () => {
      await rolledBack(prisma, async (client) => {
        const mine = await house(client);
        const theirs = await house(client);
        await mine.record();
        // The same form key at two landlords is two payouts.
        await theirs.record();
        const { id } = await theirs.only();
        await expect(mine.record({ propertyId: theirs.propertyId }, 'key-2')).rejects.toThrow(
          'This property was removed.',
        );
        const { id: own } = await mine.only();
        await expect(
          changePayout(
            ...([mine.organizationId, own] as const),
            mine.input({ propertyId: theirs.propertyId }),
            client,
          ),
        ).rejects.toThrow('This property was removed.');
        await expect(changePayout(mine.organizationId, id, mine.input(), client)).rejects.toThrow(
          'This payout was removed.',
        );
        await removePayout(mine.organizationId, id, client);
        expect(await theirs.only()).toMatchObject({ id, amountCents: 170_000 });
        expect(await theirs.state()).toEqual([170_000, 15_000, 0]);
      });
    });
  },
);
