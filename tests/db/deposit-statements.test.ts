import type { PrismaClient as Client } from '@prisma/client';
import { PDFDocument } from 'pdf-lib';
import { afterAll, describe, expect, it } from 'vitest';
import { addNote, addPhoto, addRoom, changeNote } from '@/lib/condition/store';
import { connect } from '@/lib/db/connect';
import { previewLetter, reopenStatement, sendStatement } from '@/lib/deposits/send';
import {
  changeDraft,
  deadlineOf,
  readStatement,
  removeDeduction,
  saveDeduction,
  sayWhere,
  usualDeadline,
} from '@/lib/deposits/store';
import { computeBalance, owedCharges } from '@/lib/ledger/core';
import { changeReceived, recordReceived, removeReceived } from '@/lib/ledger/received';
import { fitRefunds, refundPayment } from '@/lib/ledger/refunds';
import {
  leasesBehind,
  leaseTerms,
  ownerPayouts,
  toLedgerCharge,
  toLedgerPayment,
} from '@/lib/ledger/store';
import { terminateLease } from '@/lib/leases/service';
import { loadPropertyWorkspaceReturns } from '@/lib/metrics/queries';
import { loadMoney } from '@/lib/money/load';
import { loanPayments, saveMortgage } from '@/lib/mortgages/service';
import { actualReturnsService } from '@/lib/returns/actual-service';
import { loadCollectionSeries } from '@/lib/returns/collected';
import { resolvePeriod } from '@/lib/returns/period';
import { loadReturnsOverview } from '@/lib/returns/queries';
import { loadTaxes } from '@/lib/taxes/load';
import { printedText } from '../support/pdf';
import { changeTo } from './charges';
import { byCheck, depositOn, drafts, leave, now, read, send, year } from './deposit-landlord';
import { d } from './landlord';
import { notesOn } from './notes';
import { rolledBack } from './rolled-back';
import { phonePhoto, stayLandlord, type StayLandlord } from './stay-landlord';

const GONE = 'This is gone. Reload the page.';
const SENT = 'This statement was sent. Reopen it first.';
const ON_STATEMENT = 'This is on the deposit statement. Reopen it to change this.';

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('deposit statements', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());
  const check = (title: string, run: (h: StayLandlord, client: Client) => Promise<void>) =>
    it(title, () =>
      rolledBack(prisma, async (client) => run(await stayLandlord(client, now), client)),
    );

  /** What every lease owes, or has too much on it. */
  const standing = async (client: Client, { organizationId }: StayLandlord) => {
    const leases = await client.lease.findMany({
      where: { organizationId },
      include: { charges: true, payments: true },
      orderBy: { startDate: 'asc' },
    });
    return leases.map((lease) => {
      const payments = lease.payments.map(toLedgerPayment);
      const charges = owedCharges(leaseTerms(lease), lease.charges.map(toLedgerCharge), payments);
      const { outstandingCents, creditCents } = computeBalance(charges, payments);
      return (outstandingCents - creditCents) / 100;
    });
  };
  /** Everything that sending a statement writes to, to compare it. */
  const books = async (client: Client, { organizationId }: StayLandlord) => {
    const all = { where: { organizationId }, orderBy: { id: 'asc' } } as const;
    const [charges, payments, returns] = await Promise.all([
      client.charge.findMany(all),
      client.payment.findMany(all),
      client.depositReturn.findMany(all),
    ]);
    return { charges, payments, returns: returns.map((row) => ({ ...row, updatedAt: null })) };
  };

  describe('begin', () => {
    check('when the last lease of a stay ends, where there was a deposit', async (h, client) => {
      const lease = await year(h, client);
      expect(await drafts(client, h)).toEqual([]);
      await leave(h, client, lease.id);
      expect(await drafts(client, h)).toMatchObject([
        { leaseId: lease.id, sentAt: null, held: null, within: null, replyTo: null },
      ]);

      // Without one there is nothing to go back.
      const none = await h.lives([await h.resident('Casey Wu')], '2026-01-01', { term: 'FIXED' });
      await terminateLease(h.organizationId, none.id, client, now);
      expect(await drafts(client, h)).toHaveLength(1);

      // One that only the lease speaks of was held all the same.
      const said = await h.lives([await h.resident('Sam Lee')], '2026-03-01', { deposit: '900' });
      await terminateLease(h.organizationId, said.id, client, now);
      expect((await drafts(client, h)).map(({ leaseId }) => leaseId)).toEqual([lease.id, said.id]);
    });

    check('not before everybody has left, renewals included', async (h, client) => {
      const first = await year(h, client);
      const renewal = await h.lives([h.alex], '2027-01-01', { unitId: first.unitId });
      const other = await h.lives([h.alex], '2028-01-01', { unitId: first.unitId });
      await terminateLease(h.organizationId, other.id, client, now);
      expect(await drafts(client, h)).toEqual([]);
      // They leave under the renewal. The deposit came with the lease before.
      await terminateLease(h.organizationId, renewal.id, client, now, d('2027-01-03'));
      expect(await drafts(client, h)).toMatchObject([{ leaseId: renewal.id }]);
      const { deposit, statement } = await read(client, h, renewal.id);
      expect(deposit.leases.map(({ id }) => id)).toEqual([first.id, renewal.id]);
      expect(statement).toMatchObject({ from: '2026-01-01', until: '2027-01-03' });
    });

    check('once a renewal that nobody moved into is called off', async (h, client) => {
      const first = await year(h, client);
      const renewal = await h.lives([h.alex], '2027-02-01', { unitId: first.unitId });
      await leave(h, client, first.id, '2026-12-31');
      expect(await drafts(client, h)).toHaveLength(1);
      await client.depositReturn.deleteMany({ where: { organizationId: h.organizationId } });
      await client.lease.update({ where: { id: first.id }, data: { moveOutDate: null } });
      await terminateLease(h.organizationId, renewal.id, client, now);
      expect(await drafts(client, h)).toMatchObject([{ leaseId: first.id }]);
    });

    check('not for whoever left the home long before', async (h, client) => {
      const lease = await year(h, client);
      const over = { unitId: lease.unitId, deposit: '900', status: 'ENDED' } as const;
      await h.lives([await h.resident('Casey Wu')], '2024-01-01', over);
      await leave(h, client, lease.id);
      expect(await drafts(client, h)).toMatchObject([{ leaseId: lease.id }]);
    });

    check('with the address of the letter before', async (h, client) => {
      const next = async (name: string) =>
        (await h.lives([await h.resident(name)], '2026-01-01', { deposit: '900' })).id;
      for (const [name, replyTo, day] of [
        ['Casey Wu', '1 Oak Ave', '2026-11-01'],
        ['Sam Lee', '2 Elm Ave', '2026-12-01'],
      ])
        await changeDraft(h.jordan, await next(name), { replyTo }, { client, now: d(day) });
      const last = await next('Robin Hale');
      expect((await read(client, h, last)).statement.replyTo).toBe('2 Elm Ave');
      await terminateLease(h.organizationId, last, client, now);
      expect((await drafts(client, h)).at(-1)).toMatchObject({ replyTo: '2 Elm Ave' });
    });

    check('with what their lease says about it, and move on with them', async (h, client) => {
      const terms = (period: string, address: string) => ({
        context: { values: { deposit_return_period: period, landlord_address: address } },
        items: [{ id: 'deposit', body: `Landlord will return it within ${period}.` }],
      });
      const lease = await year(h, client, { termsSnapshot: terms('21 days', '9 Cedar Row') });
      const { id: leaseId } = lease;
      // Somebody already knows about a deduction.
      await saveDeduction(
        h.jordan,
        leaseId,
        null,
        { what: 'Broken window', cents: 120_00, roomId: null },
        { client, now: d('2026-11-20') },
      );
      const draft = { within: '21 days', replyTo: '9 Cedar Row' };
      expect(await drafts(client, h)).toMatchObject([{ leaseId, ...draft }]);
      const renewal = await h.lives([h.alex], '2027-01-01', {
        unitId: lease.unitId,
        termsSnapshot: terms('45 days', '10 Pine St'),
      });
      await terminateLease(h.organizationId, renewal.id, client, now, d('2027-01-03'));
      expect(await drafts(client, h)).toMatchObject([
        { leaseId: renewal.id, within: '45 days', replyTo: '10 Pine St' },
      ]);
      const now_ = await read(client, h, leaseId);
      expect(now_.statement.deductions).toMatchObject([{ what: 'Broken window', cents: 120_00 }]);
      // Seen from either lease it is the same.
      expect(now_.seen).toBe((await read(client, h, renewal.id)).seen);
      expect(deadlineOf(now_.deposit, now_.within)).toEqual(d('2027-02-17'));
    });
  });

  check('say how the money stands, and by when it has to go back', async (h, client) => {
    const lease = await year(h, client);
    await h.pay(lease.id, '850.00', '2026-12-10');
    await leave(h, client, lease.id);
    const first = await read(client, h, lease.id);
    expect(first.statement).toEqual({
      version: 1,
      home: 'Maple Court 101',
      address: 'Maple Court, 1 Maple St, Unit 101, Austin, TX 78701',
      tenants: ['Alex Rivera'],
      landlord: 'Harbor Homes',
      replyTo: null,
      note: null,
      sendTo: null,
      from: '2026-01-01',
      until: '2026-12-31',
      held: [{ name: 'Security deposit', cents: 1850_00 }],
      unpaid: [{ name: 'December rent', cents: 1000_00, due: '2026-12-01' }],
      inHand: 1850_00,
      owing: 1000_00,
      back: 850_00,
      short: 0,
      kept: 1000_00,
      deductions: [],
      paid: null,
    });
    // Texas gives 30 days, counted from the day they left.
    expect(first.within).toBeNull();
    expect(deadlineOf(first.deposit, first.within)).toEqual(d('2027-01-30'));

    const options = { client, now };
    const { jordan } = h;
    const blind = { what: 'Broken blind', cents: 45_00, roomId: null };
    const id = await saveDeduction(jordan, lease.id, null, blind, options);
    await saveDeduction(jordan, lease.id, id, { ...blind, cents: 55_00 }, options);
    await changeDraft(jordan, lease.id, { interestCents: 12_34, replyTo: '9 Cedar Row' }, options);
    await sayWhere(h.alex, lease.id, '14 Elm St\nDallas, TX 75201', options);
    const then = await read(client, h, lease.id);
    expect(then.seen).not.toBe(first.seen);
    expect(then.statement).toMatchObject({
      held: [
        { name: 'Security deposit', cents: 1850_00 },
        { name: 'Interest', cents: 12_34 },
      ],
      deductions: [{ id, what: 'Broken blind', cents: 55_00, room: null }],
      back: 807_34,
      replyTo: '9 Cedar Row',
      sendTo: '14 Elm St\nDallas, TX 75201',
    });
    expect(then.deposit.row).toMatchObject({ sendToBy: 'Alex Rivera', sendToOn: now });

    await removeDeduction(jordan, id, { ...options, storage: h.storage });
    await changeDraft(jordan, lease.id, { interestCents: 0, note: 'Thank you.' }, options);
    expect((await read(client, h, lease.id)).statement).toMatchObject({
      ...{ back: 850_00, note: 'Thank you.' },
    });
    await changeDraft(jordan, lease.id, { note: null }, options);
    expect((await read(client, h, lease.id)).statement).toMatchObject({
      ...{ back: 850_00, note: null, replyTo: '9 Cedar Row' },
    });
    await expect(removeDeduction(jordan, id, { ...options, storage: h.storage })).rejects.toThrow(
      GONE,
    );
  });

  check('take the deposit from the lease where the ledger has none', async (h, client) => {
    const lease = await h.lives([h.alex], '2026-01-01', { deposit: '1500.00', term: 'FIXED' });
    await leave(h, client, lease.id);
    const { statement, deposit } = await read(client, h, lease.id);
    expect(deposit.account.typed).toBe(true);
    expect(statement).toMatchObject({
      held: [{ name: 'Security deposit', cents: 1500_00 }],
      back: 1500_00,
    });
    await changeDraft(h.jordan, lease.id, { heldCents: 1400_00 }, { client, now });
    expect((await read(client, h, lease.id)).statement.back).toBe(1400_00);
    // Somebody never paid it.
    await changeDraft(h.jordan, lease.id, { heldCents: 0 }, { client, now });
    await expect(send(h, client, lease.id)).rejects.toThrow('There is nothing to settle.');
  });

  describe('once they are sent', () => {
    check('nothing is held any more, and the ledger says why', async (h, client) => {
      const lease = await year(h, client);
      const { alex, jordan } = h;
      await h.pay(lease.id, '2000.00', '2026-12-10');
      await leave(h, client, lease.id);
      const options = { client, now };
      const taken = { what: 'Carpet cleaning', cents: 180_00, roomId: null };
      const deduction = await saveDeduction(jordan, lease.id, null, taken, options);
      // What they paid too much. Their deposit is still theirs besides.
      expect(await standing(client, h)).toEqual([-150]);
      const before = await books(client, h);

      const { returnId, statement } = await send(h, client, lease.id);
      expect(statement).toMatchObject({
        held: [
          { name: 'Security deposit', cents: 1850_00 },
          { name: 'Paid ahead', cents: 150_00 },
        ],
        unpaid: [],
        inHand: 2000_00,
        back: 1820_00,
        kept: 180_00,
        paid: byCheck,
      });
      // Nobody owes anything, and nobody has anything left.
      expect(await standing(client, h)).toEqual([0]);
      const row = await client.depositReturn.findUniqueOrThrow({
        where: { id: returnId },
        include: { charges: { orderBy: { kind: 'asc' } }, payments: true, letter: true },
      });
      expect(row).toMatchObject({
        sentAt: now,
        sentBy: 'Jordan Mills',
        settledOn: d('2027-01-04'),
        paidWith: 'CHECK',
        checkNumber: '1042',
        statement,
        letter: { kind: 'NOTICE', leaseId: lease.id, name: 'Deposit statement Jan 4, 2027.pdf' },
      });
      expect(row.charges).toMatchObject([
        { kind: 'DEPOSIT' },
        { kind: 'OTHER', description: 'Carpet cleaning', dueDate: d('2027-01-04') },
      ]);
      const sums = row.payments.map(({ status, amount, providerReference }) => [
        status,
        Number(amount),
        providerReference?.split(':')[0],
      ]);
      // $1,850 came with the first rent, and $150 with that of December.
      expect(sums.sort()).toEqual([
        ['REFUNDED', 150, 'deposit'],
        ['REFUNDED', 1850, 'deposit'],
        ['SUCCEEDED', 180, 'kept'],
      ]);
      expect(
        await notesOn(client, { leaseId: lease.id, message: { startsWith: 'Deposit' } }),
      ).toMatchObject([
        { actorName: 'Jordan Mills', message: 'Deposit statement sent · $1,820.00 returned' },
      ]);

      // It stays as it is.
      await expect(send(h, client, lease.id)).rejects.toThrow('This statement was sent already.');
      // One at a time: they share the test's transaction.
      for (const refused of [
        () => saveDeduction(jordan, lease.id, null, taken, options),
        () => removeDeduction(jordan, deduction, { ...options, storage: h.storage }),
        () => changeDraft(jordan, lease.id, { interestCents: 1 }, options),
        () => sayWhere(alex, lease.id, '14 Elm St', options),
      ])
        await expect(refused()).rejects.toThrow(SENT);

      // Taken back, everything is as it was, and the letter is still there.
      await reopenStatement(jordan, lease.id, options);
      expect(await books(client, h)).toEqual(before);
      expect(await client.document.count({ where: { leaseId: lease.id } })).toBe(1);
      await expect(reopenStatement(jordan, lease.id, options)).rejects.toThrow(GONE);
      await send(h, client, lease.id);
      expect(await standing(client, h)).toEqual([0]);
    });

    check(
      'what the deposit doesn’t reach for is still owed, and can be paid',
      async (h, client) => {
        const lease = await year(h, client);
        await leave(h, client, lease.id);
        const options = { client, now };
        const paint = { what: 'Paint', cents: 300_00, roomId: null };
        await saveDeduction(h.jordan, lease.id, null, paint, options);
        const { statement } = await send(h, client, lease.id, null);
        expect(statement).toMatchObject({ back: 0, short: 300_00, kept: 1850_00, paid: null });
        expect(await standing(client, h)).toEqual([300]);

        // What comes in after it is a payment like any other. What was there before stays.
        const input = { paidAt: d('2027-01-05'), paidWith: 'ZELLE', checkNumber: null, note: null };
        const after = { client, now: new Date('2027-01-06T10:00:00Z') };
        const editor = { organizationId: h.organizationId, name: 'Jordan Mills' };
        const saved = await recordReceived(
          h.organizationId,
          { leaseId: lease.id, key: 'later' },
          { ...input, paidWith: 'ZELLE', amountCents: 300_00 },
          after,
        );
        expect(await standing(client, h)).toEqual([0]);
        const { paymentId } = saved as { paymentId: string };
        await client.payment.update({
          where: { id: paymentId },
          data: { createdAt: new Date('2027-01-05T09:00:00Z') },
        });
        await removeReceived(editor, paymentId, after);
        expect(await standing(client, h)).toEqual([300]);

        const [january, december, other] = await Promise.all([
          client.payment.findFirstOrThrow({
            where: { leaseId: lease.id, status: 'SUCCEEDED', depositReturnId: null },
          }),
          client.charge.findFirstOrThrow({
            where: { leaseId: lease.id, dueDate: d('2026-12-01') },
          }),
          client.charge.findFirstOrThrow({ where: { leaseId: lease.id, kind: 'OTHER' } }),
        ]);
        await client.payment.update({
          where: { id: january.id },
          data: { providerReference: 'manual:one:two' },
        });
        await expect(removeReceived(editor, january.id, after)).rejects.toThrow(ON_STATEMENT);
        await expect(
          changeReceived(
            editor,
            january.id,
            { ...input, paidAt: d('2026-01-01'), paidWith: 'ZELLE', amountCents: 100 },
            after,
          ),
        ).rejects.toThrow(ON_STATEMENT);
        for (const { id } of [december, other])
          await expect(changeTo(client, editor, id, 0)).rejects.toThrow(ON_STATEMENT);
        await reopenStatement(h.jordan, lease.id, options);
        await removeReceived(editor, january.id, after);
      },
    );

    check('a day before today counts from then', async (h, client) => {
      const lease = await year(h, client);
      await h.pay(lease.id, '1850.00', '2026-12-05');
      await leave(h, client, lease.id);
      const { returnId } = await send(h, client, lease.id, { ...byCheck, on: '2027-01-02' });
      const { payments, settledOn } = await client.depositReturn.findUniqueOrThrow({
        where: { id: returnId },
        include: { payments: true },
      });
      expect(settledOn).toEqual(d('2027-01-02'));
      expect(payments.map(({ refundedAt }) => refundedAt?.toISOString())).toEqual([
        '2027-01-02T23:59:59.999Z',
      ]);
    });

    check('a day before their last payment counts from that one', async (h, client) => {
      const lease = await year(h, client);
      await leave(h, client, lease.id);
      await h.pay(lease.id, '1850.00', '2027-01-03');
      await send(h, client, lease.id, { ...byCheck, on: '2027-01-02' });
      const back = await client.payment.findMany({ where: { depositReturnId: { not: null } } });
      expect(back.map(({ refundedAt }) => refundedAt)).toEqual([d('2027-01-03')]);
    });

    check('a stay over several leases is settled in one', async (h, client) => {
      const first = await year(h, client);
      await h.pay(first.id, '1850.00', '2026-12-01');
      const renewal = await h.lives([h.alex], '2027-01-01', {
        unitId: first.unitId,
        deposit: '1850.00',
      });
      await h.post(now);
      // They were gone at the end of January, with that month unpaid.
      const later = new Date('2027-02-02T12:00:00Z');
      await terminateLease(h.organizationId, renewal.id, client, later, d('2027-01-31'));
      const before = await books(client, h);
      const { seen, statement } = (await readStatement(client, h.organizationId, first.id, later))!;
      expect(statement).toMatchObject({
        held: [{ name: 'Security deposit', cents: 1850_00 }],
        unpaid: [{ name: 'January rent', cents: 1850_00 }],
        back: 0,
      });
      const options = { client, now: later, storage: h.storage };
      await sendStatement(h.jordan, first.id, { seen, paid: null }, options);
      expect(await standing(client, h)).toEqual([0, 0]);
      await reopenStatement(h.jordan, renewal.id, options);
      expect(await books(client, h)).toEqual(before);
    });

    check('in the evening, it has the date of whoever sends it', async (h, client) => {
      const lease = await year(h, client);
      await h.pay(lease.id, '1850.00', '2026-12-10');
      await leave(h, client, lease.id);
      // Ten in the evening of January 4 in Chicago.
      const evening = new Date('2027-01-05T04:00:00Z');
      const jordan = { ...h.jordan, zone: 'America/Chicago' };
      const options = { client, now: evening, storage: h.storage };
      const words = async (body: Uint8Array) => printedText(await PDFDocument.load(body));
      const preview = (await previewLetter(jordan, lease.id, options))!;
      expect(preview.name).toBe('Deposit statement 2027-01-04.pdf');
      expect(await words(preview.body)).toMatch(/^Harbor Homes January 4, 2027 Alex Rivera/);
      const { seen } = (await readStatement(client, h.organizationId, lease.id, evening))!;
      // They say that it goes out today.
      const said = { seen, sentOn: '2027-01-04', paid: byCheck };
      const { returnId } = await sendStatement(jordan, lease.id, said, options);
      const { letter, ...row } = await client.depositReturn.findUniqueOrThrow({
        where: { id: returnId },
        include: { letter: true },
      });
      expect(row).toMatchObject({ sentAt: evening, sentOn: null, settledOn: d('2027-01-04') });
      expect(letter!.name).toBe('Deposit statement Jan 4, 2027.pdf');
      const sent = await words((await h.storage.get(letter!.storageKey))!.body);
      expect(sent).toMatch(/^Harbor Homes January 4, 2027 Alex Rivera/);
      expect(sent).not.toContain('Recorded');
    });

    check('one that went out earlier is written down with its day', async (h, client) => {
      const lease = await year(h, client);
      await h.pay(lease.id, '850.00', '2026-12-10');
      await leave(h, client, lease.id);
      const note = 'The rest came off for December.';
      await changeDraft(h.jordan, lease.id, { note }, { client, now });
      const before = await books(client, h);
      const options = { client, now, storage: h.storage };
      const { seen } = await read(client, h, lease.id);
      const sent = (sentOn: string, on: string) =>
        sendStatement(h.jordan, lease.id, { seen, sentOn, paid: { ...byCheck, on } }, options);
      const early = 'This is before they moved in.';
      await expect(sent('2025-12-31', '2027-01-04')).rejects.toMatchObject({
        ...{ message: early, field: 'sentOn' },
      });
      await expect(sent('2027-01-02', '2025-12-31')).rejects.toMatchObject({
        ...{ message: early, field: 'date' },
      });
      const { returnId, statement } = await sent('2027-01-02', '2027-01-03');
      expect(statement).toMatchObject({ note, back: 850_00 });
      const row = await client.depositReturn.findUniqueOrThrow({
        where: { id: returnId },
        include: { letter: true },
      });
      // The money moved when it was paid. Nobody hides when all of this was entered.
      expect(row).toMatchObject({
        ...{ sentAt: now, sentOn: d('2027-01-02'), settledOn: d('2027-01-03'), statement },
        letter: { name: 'Deposit statement Jan 2, 2027.pdf', createdAt: now },
      });
      const { body } = (await h.storage.get(row.letter!.storageKey))!;
      const letter = printedText(await PDFDocument.load(body));
      expect(letter).toContain('Harbor Homes January 2, 2027');
      expect(letter).toContain(note);
      expect(
        await notesOn(client, { leaseId: lease.id, message: { startsWith: 'Deposit' } }),
      ).toMatchObject([{ message: 'Deposit statement sent Jan 2, 2027 · $850.00 returned' }]);
      await reopenStatement(h.jordan, lease.id, { client, now });
      expect(await books(client, h)).toEqual(before);

      // The day it is written down on is no other day.
      const again = await sent('2027-01-04', '2027-01-04');
      const now_ = { where: { id: again.returnId } };
      expect(await client.depositReturn.findUniqueOrThrow(now_)).toMatchObject({
        ...{ sentAt: now, sentOn: null },
      });
    });

    check('without money to return, it is settled the day it went out', async (h, client) => {
      const lease = await year(h, client);
      await leave(h, client, lease.id);
      const { seen } = await read(client, h, lease.id);
      const { returnId } = await sendStatement(
        h.jordan,
        lease.id,
        { seen, paid: null, sentOn: '2027-01-02' },
        { client, now, storage: h.storage },
      );
      expect(
        await client.depositReturn.findUniqueOrThrow({ where: { id: returnId } }),
      ).toMatchObject({ settledOn: d('2027-01-02') });
    });

    check('whatever they rent next begins anew', async (h, client) => {
      const first = await year(h, client);
      await h.pay(first.id, '1850.00', '2026-12-01');
      await leave(h, client, first.id);
      await send(h, client, first.id);
      // They change their mind, and stay with a new deposit.
      const again = await h.lives([h.alex], '2027-01-01', { unitId: first.unitId });
      await depositOn(client, h, again.id, '2000.00', '2027-01-01');
      await h.pay(again.id, '2000.00', '2027-01-04');
      const next = await read(client, h, again.id);
      expect(next.deposit).toMatchObject({ row: null, over: false });
      expect(next.statement.held).toEqual([{ name: 'Security deposit', cents: 2000_00 }]);
      await saveDeduction(
        h.jordan,
        again.id,
        null,
        { what: 'Key', cents: 20_00, roomId: null },
        { client, now },
      );
      // The first one is still there from its own lease.
      expect((await read(client, h, first.id)).deposit.row).toMatchObject({ sentAt: now });
    });

    check('one that is taken back joins the next one', async (h, client) => {
      const { jordan, organizationId } = h;
      const options = { client, now };
      const first = await year(h, client);
      await h.pay(first.id, '1850.00', '2026-12-01');
      await leave(h, client, first.id);
      const off = (what: string, cents: number) => ({ what, cents, roomId: null });
      await saveDeduction(jordan, first.id, null, off('Blind', 45_00), options);
      const said = { interestCents: 10_00, note: 'Thank you.', replyTo: '9 Cedar Row' };
      await changeDraft(jordan, first.id, said, options);
      await sayWhere(h.alex, first.id, '14 Elm St', options);
      const { returnId } = await send(h, client, first.id);
      // They change their mind, and stay with a new deposit.
      const next = await h.lives([h.alex], '2027-01-01', { unitId: first.unitId });
      await depositOn(client, h, next.id, '2000.00', '2027-01-01');
      await h.pay(next.id, '2000.00', '2027-01-04');
      await saveDeduction(jordan, next.id, null, off('Key', 20_00), options);
      const more = { interestCents: 5_00, note: 'Keep the key.' };
      await changeDraft(jordan, next.id, { ...more, replyTo: null }, options);

      // The next one is sent as well: they are taken back one after the other.
      const later = new Date('2027-02-02T12:00:00Z');
      await terminateLease(organizationId, next.id, client, later, d('2027-01-31'));
      const { seen } = (await readStatement(client, organizationId, next.id, later))!;
      const sent = { client, now: later, storage: h.storage };
      const paid = { ...byCheck, on: '2027-02-02' };
      await sendStatement(jordan, next.id, { seen, paid }, sent);
      await expect(reopenStatement(jordan, first.id, { client, now: later })).rejects.toMatchObject(
        {
          message: 'Reopen the statement of their next lease first.',
        },
      );
      await reopenStatement(jordan, next.id, { client, now: later });
      await reopenStatement(jordan, first.id, { client, now: later });

      const [row, ...others] = await drafts(client, h);
      expect(others).toEqual([]);
      expect(row).toMatchObject({
        ...{ leaseId: next.id, sentAt: null, held: null, note: 'Thank you.\nKeep the key.' },
        ...{ replyTo: '9 Cedar Row', sendTo: '14 Elm St', sendToBy: 'Alex Rivera', sendToOn: now },
      });
      expect(row.id).not.toBe(returnId);
      const joined = (await readStatement(client, organizationId, first.id, later))!;
      expect(joined.statement).toMatchObject({
        ...{ from: '2026-01-01', until: '2027-01-31', back: 3800_00 },
        held: [
          { name: 'Security deposit', cents: 3850_00 },
          { name: 'Interest', cents: 15_00 },
        ],
        deductions: [
          { what: 'Blind', cents: 45_00 },
          { what: 'Key', cents: 20_00 },
        ],
      });
      // It is the same one from either lease, and goes out as one.
      const { seen: both } = (await readStatement(client, organizationId, next.id, later))!;
      expect(both).toBe(joined.seen);
      await sendStatement(jordan, first.id, { seen: both, paid }, sent);
      expect(await standing(client, h)).toEqual([0, 0]);
    });

    check('one that is taken back brings what the next one doesn’t say', async (h, client) => {
      const { jordan } = h;
      const options = { client, now };
      const first = await h.lives([h.alex], '2026-01-01', { deposit: '1500.00', term: 'FIXED' });
      await leave(h, client, first.id);
      const told = { note: 'Thank you.', replyTo: '9 Cedar Row' };
      await changeDraft(jordan, first.id, { heldCents: 1400_00, ...told }, options);
      await sayWhere(jordan, first.id, '1 Old St', options);
      await send(h, client, first.id);
      const next = await h.lives([h.alex], '2027-01-01', { unitId: first.unitId });
      await sayWhere(jordan, next.id, '2 New St', options);
      const more = { interestCents: 5_00, replyTo: '8 Birch Rd' };
      await changeDraft(jordan, next.id, { heldCents: 500_00, ...more }, options);
      await reopenStatement(jordan, first.id, options);
      const [{ held, interest, ...row }, ...others] = await drafts(client, h);
      expect(others).toEqual([]);
      expect([held, interest].map(Number)).toEqual([1900, 5]);
      expect(row).toMatchObject({
        ...{ leaseId: next.id, note: 'Thank you.', sendTo: '2 New St', sendToBy: 'Jordan Mills' },
        replyTo: '8 Birch Rd',
      });
    });
  });

  describe('by when they have to go back', () => {
    check('is what the landlord says, or else the usual day', async (h, client) => {
      const { jordan, organizationId } = h;
      const lease = await year(h, client);
      const options = { client, now };
      const due = async () => {
        const { deposit, within } = await read(client, h, lease.id);
        return deadlineOf(deposit, within);
      };
      const say = (day: string | null) =>
        changeDraft(jordan, lease.id, { dueOn: day ? d(day) : null }, options);
      await expect(say('2027-02-15')).rejects.toMatchObject({
        message: 'They haven’t moved out yet.',
      });
      await leave(h, client, lease.id, '2026-12-20');
      expect(await due()).toEqual(d('2027-01-19'));
      const told = { where: { organizationId }, data: { remindedAt: now } };
      await client.depositReturn.updateMany(told);
      await say('2027-02-15');
      expect(await due()).toEqual(d('2027-02-15'));
      // Another day is news to the team.
      expect(await drafts(client, h)).toMatchObject([{ remindedAt: null }]);
      const { deposit, within } = await read(client, h, lease.id);
      expect(usualDeadline(deposit, within)).toEqual(d('2027-01-19'));

      await expect(say('2026-12-19')).rejects.toMatchObject({
        message: 'This is before they moved out.',
      });
      await say('2026-12-20');
      expect(await due()).toEqual(d('2026-12-20'));
      // They stayed longer than anybody thought: the day means nothing any more.
      const stayed = { where: { id: lease.id }, data: { moveOutDate: d('2026-12-31') } };
      await client.lease.update(stayed);
      expect(await due()).toEqual(d('2027-01-30'));
      await say('2027-01-20');
      await say(null);
      expect(await due()).toEqual(d('2027-01-30'));
      // Other words leave it alone, and what was told as well.
      await say('2027-01-20');
      await client.depositReturn.updateMany(told);
      await changeDraft(jordan, lease.id, { note: 'Thank you.' }, options);
      expect(await due()).toEqual(d('2027-01-20'));
      expect(await drafts(client, h)).toMatchObject([{ remindedAt: now }]);
    });
  });

  describe('are refused', () => {
    check('while they live there, money is on its way, or something changed', async (h, client) => {
      const lease = await year(h, client);
      const paid = { with: 'CASH', checkNumber: null, on: '2027-01-04' } as const;
      await expect(send(h, client, lease.id, paid)).rejects.toThrow('They haven’t moved out yet.');
      await leave(h, client, lease.id);
      const pending = await h.pay(lease.id, '100.00', '2027-01-03', 'PENDING');
      await expect(send(h, client, lease.id, paid)).rejects.toThrow(
        'A payment is still on its way.',
      );
      await client.payment.update({ where: { id: pending.id }, data: { status: 'SUCCEEDED' } });
      await expect(send(h, client, lease.id, null)).rejects.toThrow('Say how you pay it back.');
      await expect(send(h, client, lease.id, { ...paid, on: '2025-12-31' })).rejects.toThrow(
        'This is before they moved in.',
      );

      const { seen } = await read(client, h, lease.id);
      const paint = { what: 'Paint', cents: 30_00, roomId: null };
      await saveDeduction(h.jordan, lease.id, null, paint, { client, now });
      const options = { client, now, storage: h.storage };
      const changed = 'Something changed in the meantime. Look at it again.';
      await expect(sendStatement(h.jordan, lease.id, { seen, paid }, options)).rejects.toThrow(
        changed,
      );
      // A receipt is a part of it.
      const { organizationId } = h;
      const without = await read(client, h, lease.id);
      await client.document.create({
        data: {
          ...{ organizationId, depositDeductionId: without.deposit.row!.deductions[0].id },
          ...{ kind: 'RECEIPT', name: 'Paint.pdf', mimeType: 'application/pdf' },
          ...{ storageKey: `org/${organizationId}/paint.pdf`, sizeBytes: BigInt(1) },
        },
      });
      await expect(
        sendStatement(h.jordan, lease.id, { seen: without.seen, paid }, options),
      ).rejects.toThrow(changed);
      // Nobody sends one but the landlord.
      const now_ = await read(client, h, lease.id);
      const theirs = { seen: now_.seen, paid };
      await expect(sendStatement(h.alex, lease.id, theirs, options)).rejects.toThrow(GONE);
      expect(h.storage.keys()).toEqual([]);
    });

    check('when something changes while the letter is drawn', async (h, client) => {
      const lease = await year(h, client);
      await leave(h, client, lease.id);
      const { seen } = await read(client, h, lease.id);
      const paint = { what: 'Paint', cents: 30_00, roomId: null };
      const storage = {
        ...h.storage,
        put: async (key: string, body: Uint8Array) => {
          await h.storage.put(key, body);
          await saveDeduction(h.jordan, lease.id, null, paint, { client, now });
        },
      };
      await expect(
        sendStatement(h.jordan, lease.id, { seen, paid: null }, { client, now, storage }),
      ).rejects.toThrow('Something changed in the meantime. Look at it again.');
      expect(h.storage.keys()).toEqual([]);
      expect(await drafts(client, h)).toMatchObject([{ sentAt: null, letterId: null }]);
    });

    check('in Florida, where they can object to what is kept but not where', async (h, client) => {
      const { organizationId, jordan } = h;
      const lease = await year(h, client);
      await client.property.updateMany({ where: { organizationId }, data: { state: 'FL' } });
      await leave(h, client, lease.id);
      const missing = 'Add your address first.';
      await expect(send(h, client, lease.id, null)).rejects.toThrow(missing);
      // With December's rent all of it goes back, and nobody objects to that.
      const { id } = await h.pay(lease.id, '1850.00', '2026-12-05');
      await send(h, client, lease.id);
      await reopenStatement(jordan, lease.id, { client, now });
      await client.payment.delete({ where: { id } });
      await expect(send(h, client, lease.id, null)).rejects.toThrow(missing);
      await changeDraft(jordan, lease.id, { replyTo: '1 Bay St\nTampa FL 33602' }, { client, now });
      expect((await send(h, client, lease.id, null)).statement).toMatchObject({ kept: 1850_00 });
    });

    check('for another landlord', async (h, client) => {
      const lease = await year(h, client);
      await leave(h, client, lease.id);
      const other = await stayLandlord(client, now);
      const options = { client, now, storage: h.storage };
      const { seen } = await read(client, h, lease.id);
      expect(await readStatement(client, other.organizationId, lease.id, now)).toBeNull();
      const key = { what: 'Key', cents: 1, roomId: null };
      for (const refused of [
        () => saveDeduction(other.jordan, lease.id, null, key, options),
        () => changeDraft(other.jordan, lease.id, { interestCents: 1 }, options),
        () => sayWhere(other.jordan, lease.id, 'Here', options),
        () => sendStatement(other.jordan, lease.id, { seen, paid: byCheck }, options),
        () => reopenStatement(other.jordan, lease.id, options),
      ])
        await expect(refused()).rejects.toThrow(GONE);
      expect(await previewLetter(other.jordan, lease.id, options)).toBeNull();

      // Nor what is taken off in this one, under a lease of their own.
      const id = await saveDeduction(h.jordan, lease.id, null, key, options);
      const own = await year(other, client);
      await leave(other, client, own.id);
      await expect(saveDeduction(other.jordan, own.id, id, key, options)).rejects.toThrow(GONE);
      await expect(removeDeduction(other.jordan, id, options)).rejects.toThrow(GONE);
    });
  });

  describe('everything else that counts money', () => {
    /** What was earned by the pages that say so, in dollars. */
    const earned = async (client: Client, { organizationId }: StayLandlord) => {
      const property = await client.property.findFirstOrThrow({ where: { organizationId } });
      const period = resolvePeriod('CUSTOM', now, { from: '2026-01', to: '2027-01' });
      const [money, taxes, overview, building, series, actual] = [
        await loadMoney(organizationId, now, client),
        await loadTaxes(organizationId, now, client),
        await loadReturnsOverview(organizationId, period, client, now),
        await loadPropertyWorkspaceReturns(organizationId, property.id, period, client, now),
        await loadCollectionSeries(organizationId, now, 14, client),
        await actualReturnsService({ organizationId, role: 'MANAGER' }, client, () => now).load({
          ...{ propertyId: property.id, from: '2026-01-01', to: '2027-01-04' },
        }),
      ];
      const months = money.books[0].rent as Record<string, number>;
      const all = Object.values(months).reduce((sum, cents) => sum + cents, 0);
      // Every one of them comes to the same.
      expect({
        taxes: Object.values(taxes.books[0].rent).reduce((sum, cents) => sum + cents, 0),
        overview: overview.portfolio?.metrics.incomeCents,
        building: building?.property.collectedCents,
        series: series.reduce((sum, { collectedCents }) => sum + collectedCents, 0),
      }).toEqual({ taxes: all, overview: all, building: all, series: all });
      return {
        ...{ months, years: taxes.books[0].rent },
        actual: actual.ok ? actual.data.income : actual,
      };
    };

    check('has what was kept as income of that day', async (h, client) => {
      const lease = await year(h, client);
      await h.pay(lease.id, '1850.00', '2026-12-01');
      await leave(h, client, lease.id);
      const before = await earned(client, h);
      expect(before.years).toEqual({ 2026: 12 * 1850_00 });
      const cleaning = { what: 'Carpet cleaning', cents: 180_00, roomId: null };
      await saveDeduction(h.jordan, lease.id, null, cleaning, { client, now });
      // A draft changes nothing.
      expect(await earned(client, h)).toEqual(before);
      await send(h, client, lease.id);
      const after = await earned(client, h);
      expect(after.months).toEqual({ ...before.months, '2027-01': 180_00 });
      expect(after.years).toEqual({ 2026: 12 * 1850_00, 2027: 180_00 });
      await reopenStatement(h.jordan, lease.id, { client, now });
      expect(await earned(client, h)).toEqual(before);
    });

    check('pays an owner no part of it twice', async (h, client) => {
      const lease = await year(h, client);
      await leave(h, client, lease.id);
      const ready = async (month: string) =>
        (await ownerPayouts(h.organizationId, month, client)).map(({ readyCents }) => readyCents);
      expect([await ready('2026-01'), await ready('2027-01')]).toEqual([[3700_00], [0]]);
      await send(h, client, lease.id, null);
      // All of it was kept for December's rent. The owner had it with the first rent.
      expect(await ready('2027-01')).toEqual([0]);
    });

    check('has nobody owe a deposit that is settled', async (h, client) => {
      const lease = await year(h, client);
      await h.pay(lease.id, '1850.00', '2026-12-01');
      // They never paid the second one, for a pet.
      await client.charge.create({
        data: {
          ...{ organizationId: h.organizationId, leaseId: lease.id, kind: 'DEPOSIT' },
          ...{ amount: '300.00', dueDate: d('2026-06-01'), description: 'Pet deposit' },
        },
      });
      await leave(h, client, lease.id);
      const behind = () => leasesBehind(h.organizationId, {}, now, client);
      expect(await behind()).toEqual([lease.id]);
      expect(await standing(client, h)).toEqual([300]);
      const { statement } = await send(h, client, lease.id);
      expect(statement).toMatchObject({
        held: [
          { name: 'Security deposit', cents: 1850_00 },
          { name: 'Pet deposit', cents: 0, of: 300_00 },
        ],
        back: 1850_00,
      });
      expect(await standing(client, h)).toEqual([0]);
      expect(await behind()).toEqual([]);
    });

    check('refunds none of it by itself', async (h, client) => {
      const lease = await year(h, client);
      await leave(h, client, lease.id);
      const { returnId } = await send(h, client, lease.id, null);
      const settled = await client.payment.findMany({ where: { depositReturnId: returnId } });
      expect(settled.map(({ status }) => status).sort()).toEqual(['REFUNDED', 'SUCCEEDED']);
      for (const { id: paymentId } of settled) {
        await expect(
          refundPayment(
            { organizationId: h.organizationId, paymentId, idempotencyKey: 'one' },
            { client, now },
          ),
        ).rejects.toThrow('Payment belongs to a settled deposit');
        // Whatever a provider says about it.
        const back = { refundedCents: 100, feeCents: 0 };
        expect(await client.$transaction((tx) => fitRefunds(tx, paymentId, back, now))).toBe(false);
      }
    });

    check('keeps the first month there was anything', async (h, client) => {
      const { organizationId } = h;
      const { id: propertyId } = await client.property.findFirstOrThrow({
        where: { organizationId },
      });
      await client.property.update({
        where: { id: propertyId },
        data: { createdAt: d('2026-12-20'), purchasePrice: '400000', loanAmount: '300000' },
      });
      const lease = await h.lives([h.alex], '2026-12-01', {
        endDate: d('2026-12-31'),
        term: 'FIXED',
      });
      await depositOn(client, h, lease.id, '1850.00', '2026-11-15');
      await h.pay(lease.id, '1850.00', '2026-11-15');
      await saveMortgage(
        organizationId,
        null,
        propertyId,
        {
          ...{ lender: 'Bank', monthlyCents: 1000_00, firstPaymentOn: d('2020-01-01') },
          ...{ lastPaymentOn: null, amountCents: null, rate: null },
        },
        client,
      );
      const range = { start: d('2026-01-01'), end: d('2027-02-01') };
      const since = async () =>
        (await loanPayments(organizationId, range, { now, client })).get(propertyId)?.since;
      expect(await since()).toEqual(d('2026-11-01'));
      await leave(h, client, lease.id);
      await client.charge.deleteMany({ where: { organizationId, kind: 'RENT' } });
      await send(h, client, lease.id);
      expect(await since()).toEqual(d('2026-11-01'));
    });
  });

  check('tenants say where it goes, once they are about to leave', async (h, client) => {
    const { alex } = h;
    const options = { client, now: d('2026-10-01') };
    const say = (who = alex, over = options) => sayWhere(who, lease.id, '14 Elm St', over);
    const lease = await year(h, client);
    await expect(say()).rejects.toThrow(GONE);
    expect(await drafts(client, h)).toEqual([]);
    // A month before the lease ends, or as soon as they gave notice.
    await say(alex, { client, now: d('2026-12-02') });
    expect(await drafts(client, h)).toMatchObject([{ sendTo: '14 Elm St' }]);
    await client.lease.update({
      where: { id: lease.id },
      data: { moveOutDate: d('2026-11-30') },
    });
    await say();
    const casey = await h.resident('Casey Wu');
    await expect(say(casey)).rejects.toThrow(GONE);
    await expect(
      saveDeduction(alex, lease.id, null, { what: 'x', cents: 1, roomId: null }, options),
    ).rejects.toThrow(GONE);
    await expect(changeDraft(alex, lease.id, { interestCents: 1 }, options)).rejects.toThrow(GONE);
  });

  describe('the letter', () => {
    check('has everything that shows why something was taken off', async (h, client) => {
      const { alex, jordan, storage } = h;
      const options = { client, now, storage };
      const lease = await year(h, client);
      await client.lease.update({
        where: { id: lease.id },
        data: { moveOutDate: d('2026-12-31') },
      });
      const early = { ...options, now: d('2026-01-02') };
      const first = await h.start(jordan, lease.id, 'MOVE_IN', d('2026-01-02'));
      const bay = await addRoom(jordan, first, 'Bay window', early);
      await addPhoto(jordan, bay, await phonePhoto(), early);
      const last = await h.start(jordan, lease.id, 'MOVE_OUT', d('2026-12-30'));
      const cracked = await h.room(last, 'Bay window');
      await addPhoto(jordan, cracked, await phonePhoto(), options);
      const written = { ...options, now: d('2027-01-02') };
      const note = await addNote(alex, cracked, 'It was a storm', written);
      await changeNote(alex, note, 'It was the storm', options);
      const kitchen = await h.room(last, 'Kitchen');
      await addNote(jordan, kitchen, 'Clean', options);
      await leave(h, client, lease.id);

      const off = { what: 'New glass', cents: 240_00, roomId: cracked };
      const id = await saveDeduction(jordan, lease.id, null, off, options);
      // A room of the move-in, or of somebody else, is none of these.
      await expect(
        saveDeduction(jordan, lease.id, null, { ...off, roomId: bay }, options),
      ).rejects.toThrow('This room is gone. Reload the page.');
      const bill = await PDFDocument.create();
      bill.addPage([300, 400]);
      bill.addPage([300, 400]);
      const file = async (name: string, mimeType: string, body: Uint8Array) => {
        const storageKey = `org/${h.organizationId}/${name}`;
        await storage.put(storageKey, body);
        await client.document.create({
          data: {
            ...{ organizationId: h.organizationId, depositDeductionId: id, kind: 'RECEIPT' },
            ...{ name, mimeType, storageKey, sizeBytes: BigInt(body.byteLength) },
          },
        });
      };
      await file('Glazier.pdf', 'application/pdf', await bill.save());
      await file('Receipt.jpg', 'image/jpeg', await phonePhoto());
      await file('Broken.pdf', 'application/pdf', new Uint8Array([1, 2, 3]));
      await sayWhere(alex, lease.id, '14 Elm St\nDallas, TX 75201', options);

      const preview = (await previewLetter(jordan, lease.id, options))!;
      const draft = printedText(await PDFDocument.load(preview.body));
      expect(draft).toContain('December rent Due December 1, 2026 $1,850.00');
      expect(draft).toContain('Still owed $240.00');
      expect(await previewLetter(alex, lease.id, options)).toBeNull();
      // It is past midnight where this one is read.
      const far = (await previewLetter({ ...jordan, zone: 'Asia/Tokyo' }, lease.id, options))!;
      expect(printedText(await PDFDocument.load(far.body))).toContain(
        'It was the storm Alex Rivera, Jan 2, 2027, edited Jan 5, 2027',
      );

      const { seen } = await read(client, h, lease.id);
      const { returnId } = await sendStatement(jordan, lease.id, { seen, paid: null }, options);
      // From now on there is the letter itself.
      expect(await previewLetter(jordan, lease.id, options)).toBeNull();
      const { letter } = await client.depositReturn.findUniqueOrThrow({
        where: { id: returnId },
        include: { letter: true },
      });
      const pdf = await PDFDocument.load((await storage.get(letter!.storageKey))!.body);
      const text = printedText(pdf);
      expect(text).toContain(
        'Harbor Homes January 4, 2027 Alex Rivera 14 Elm St Dallas, TX 75201 Deposit statement',
      );
      expect(text).toContain('New glass Bay window $240.00');
      expect(text).toContain('Move-in Move-out');
      expect(text).toContain('It was the storm Alex Rivera, Jan 2, 2027, edited Jan 4, 2027');
      expect(text).not.toContain('Clean');
      expect(text).toContain('Glazier.pdf, attached Broken.pdf, can’t be shown');
      // The pages of the receipt come last, as they are.
      const sizes = pdf.getPages().map((page) => page.getWidth());
      expect(sizes.slice(-3)).toEqual([612, 300, 300]);

      // It is there for as long as the statement is, and so are its files.
      const files = () => client.document.count({ where: { depositDeductionId: id } });
      expect(await files()).toBe(3);
      await reopenStatement(jordan, lease.id, options);
      const kept = storage.keys().length;
      await removeDeduction(jordan, id, options);
      expect(await files()).toBe(0);
      expect(storage.keys()).toHaveLength(kept - 3);
    });
  });
});
