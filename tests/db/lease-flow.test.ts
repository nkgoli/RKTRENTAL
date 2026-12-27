import { afterAll, describe, expect, it } from 'vitest';
import { connect } from '@/lib/db/connect';
import { getLeaseSignStatus, sendLeaseForSignature, signingProblem } from '@/lib/esign/service';
import { deleteLeaseDraft } from '@/lib/lease-create/delete-draft';
import { settle } from '@/lib/lease-create/draft-model';
import {
  activateDraftLease,
  findOpenDraft,
  loadLeaseDraft,
  saveLeaseDraft,
} from '@/lib/lease-create/drafts';
import { newLeaseDraft, renewalDraft } from '@/lib/lease-create/start';
import type { WizardDraft } from '@/lib/lease-create/types';
import { neverStarted } from '@/lib/leases/current';
import { canReopen, reopenLease } from '@/lib/leases/reopen';
import { activateLease, terminateLease } from '@/lib/leases/service';
import { updateLeaseTerms } from '@/lib/leases/terms';
import { ensureRentCharges, rentKey } from '@/lib/ledger';
import { buildLeaseStatement } from '@/lib/ledger/statement';
import { leaseTerms, toLedgerCharge } from '@/lib/ledger/store';
import { smallLease } from '../lease-create/small-lease';
import { createDraft, createHome, type Home } from './home';
import { createOldLeases, oldLease } from './old-lease';
import { notesOn } from './notes';
import { rolledBack } from './rolled-back';

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('from a draft to a sent lease', () => {
  const database = connect();
  let client = database;
  const check = (name: string, run: () => Promise<void>) =>
    it(name, () =>
      rolledBack(database, async (inner) => {
        client = inner;
        await run();
      }),
    );

  const home = (options?: Parameters<typeof createHome>[1]) => createHome(client, options);
  const saved = (h: Home, change?: Partial<WizardDraft>) => createDraft(client, h, change);
  const wording = async (leaseId: string) => {
    const { termsSnapshot } = await client.lease.findUniqueOrThrow({ where: { id: leaseId } });
    return (termsSnapshot as { items: { body: string }[] }).items
      .map((item) => item.body)
      .join('\n');
  };
  const charges = async (leaseId: string) =>
    (await client.charge.findMany({ where: { leaseId }, orderBy: { amount: 'desc' } })).map(
      (charge) => [charge.kind, charge.amount.toString()],
    );
  const terms = {
    startDate: new Date('2070-01-01'),
    endDate: new Date('2070-12-31'),
    monthlyRent: '1500',
    deposit: '1500',
    lateFee: '75',
    graceDays: 5,
  };

  afterAll(() => database.$disconnect());

  check(
    'starts with the home’s rent, template and landlord, and remembers them next time',
    async () => {
      const h = await home();
      const first = await newLeaseDraft(
        h.organizationId,
        { unitId: h.unit.id, tenants: [h.tenant] },
        client,
      );
      expect(first).toMatchObject({
        flow: 2,
        monthlyRent: '1500',
        deposit: '1500',
        propertyAddress: '1 Test St, Unit 1, Austin, TX 78701',
        propertyState: 'TX',
        tenantNames: 'Tom Tenant',
        // The property's owner signs, so the lease names them and not the company account.
        lessorName: 'Olive Owner',
        lessorEmail: h.owner.email,
        options: ['auto-renew'],
        lateFeeEnabled: true,
      });
      expect(first.template?.items.length).toBeGreaterThan(20);
      await saved(h, {
        lessorName: 'Harbor Homes LLC',
        lessorPhone: '555 0100',
        landlordUtilities: ['Water'],
      });
      expect(
        await newLeaseDraft(h.organizationId, { unitId: h.otherUnit.id }, client),
      ).toMatchObject({
        lessorName: 'Harbor Homes LLC',
        lessorAddress: '100 Main Street',
        lessorPhone: '555 0100',
        landlordUtilities: ['Water'],
        tenantIds: [],
      });
    },
  );

  check('starts the day after the lease the home has now', async () => {
    const h = await home();
    const starts = async (unitId: string) =>
      (await newLeaseDraft(h.organizationId, { unitId }, client)).startDate;
    const today = new Date().toISOString().slice(0, 10);
    expect(await starts(h.unit.id)).toBe(today);
    const { leaseId } = await saved(h);
    // A draft does not take the home yet.
    expect(await starts(h.unit.id)).toBe(today);
    await activateLease(h.organizationId, leaseId, client);
    expect(await starts(h.unit.id)).toBe('2071-01-01');
    expect(await starts(h.otherUnit.id)).toBe(today);
  });

  check('starts for a couple on the day they want to move in, once the home is free', async () => {
    const h = await home();
    const other = await client.tenant.create({
      data: { organizationId: h.organizationId, name: 'Ann Other' },
    });
    const start = (from?: string) =>
      newLeaseDraft(
        h.organizationId,
        { unitId: h.unit.id, tenants: [other, h.tenant], from },
        client,
      );
    expect(await start('2070-03-15')).toMatchObject({
      startDate: '2070-03-15',
      tenantIds: [other.id, h.tenant.id],
      primaryTenantId: other.id,
      tenantNames: 'Ann Other and Tom Tenant',
    });
    const today = new Date().toISOString().slice(0, 10);
    for (const from of [undefined, '2020-01-01', 'soon'])
      expect((await start(from)).startDate).toBe(today);
  });

  check('saves as far as it goes and never over someone else’s newer copy', async () => {
    const h = await home();
    const { draft, leaseId, savedAt } = await saved(h, { monthlyRent: 'abc', tenantIds: [] });
    expect(await client.lease.findUniqueOrThrow({ where: { id: leaseId } })).toMatchObject({
      status: 'DRAFT',
    });
    expect((await loadLeaseDraft(h.organizationId, leaseId, client))?.draft.monthlyRent).toBe(
      'abc',
    );

    const save = (monthlyRent: string, basedOn?: string) =>
      saveLeaseDraft(
        h.organizationId,
        { leaseId, step: 1, draft: { ...draft, monthlyRent }, basedOn },
        client,
      );
    const mine = await save('1600', savedAt);
    expect(mine).toMatchObject({ ok: true });
    expect(await save('1700', savedAt)).toMatchObject({
      ok: false,
      theirs: { leaseId, draft: { monthlyRent: '1600' } },
    });
    expect(await save('1700')).toMatchObject({ ok: true });
    const reopened = await loadLeaseDraft(h.organizationId, leaseId, client);
    expect(reopened).toMatchObject({ step: 1, furthestStep: 5, draft: { monthlyRent: '1700' } });
    expect(
      (await client.lease.findUniqueOrThrow({ where: { id: leaseId } })).monthlyRent.toString(),
    ).toBe('1700');
  });

  check('does not start or send a lease with blanks or conflicting terms', async () => {
    const h = await home();
    const { draft, leaseId } = await saved(h);
    const broken = (body: string) => ({ ...draft, termOverrides: { home: { body } } });
    const start = (change: WizardDraft) =>
      activateDraftLease(h.organizationId, leaseId, change, client);
    expect(await start(broken('Pay at {{payment_place}}.'))).toEqual({
      ok: false,
      errors: { blanks: 'Missing: Payment place.' },
    });
    const conflict = await start(broken('Rent is $1,400 per month.'));
    expect(conflict).toMatchObject({
      ok: false,
      errors: { conflicts: 'Conflicting terms: Rent.' },
    });
    // The lease page starts drafts too.
    await expect(activateLease(h.organizationId, leaseId, client)).rejects.toThrow(
      'Finish this lease first. Conflicting terms: Rent.',
    );
    await expect(sendLeaseForSignature(h.organizationId, leaseId, client)).rejects.toThrow(
      'Conflicting terms: Rent.',
    );
    expect(await client.lease.findUniqueOrThrow({ where: { id: leaseId } })).toMatchObject({
      status: 'DRAFT',
    });
    expect(await charges(leaseId)).toEqual([]);

    expect(await start(draft)).toMatchObject({ ok: true });
    expect(await wording(leaseId)).toContain('Olive Owner rents 1 Test St, Unit 1');
    expect(await charges(leaseId)).toEqual([['DEPOSIT', '1500']]);
  });

  check('stores the wording when a finished draft is started from the lease page', async () => {
    const h = await home();
    const { leaseId } = await saved(h, {
      options: ['pets-allowed'],
      petDepositEnabled: true,
      petDeposit: '200',
    });
    await activateLease(h.organizationId, leaseId, client);
    expect(await wording(leaseId)).toContain('The pet deposit is $200.00.');
    expect(await charges(leaseId)).toEqual([
      ['DEPOSIT', '1500'],
      ['DEPOSIT', '200'],
    ]);
  });

  check('says who cannot sign before anything starts', async () => {
    const h = await home();
    const { leaseId, draft } = await saved(h);
    const problem = () => signingProblem(h.organizationId, leaseId, client);
    expect(await problem()).toBeNull();
    await client.tenant.update({ where: { id: h.tenant.id }, data: { userId: null } });
    expect((await problem())?.message).toBe('Tom Tenant can’t sign online yet. No login.');
    await saveLeaseDraft(
      h.organizationId,
      { leaseId, step: 2, draft: { ...draft, lessorEmail: 'office@example.test' } },
      client,
    );
    expect(await problem()).toEqual({
      message: `The landlord can’t sign online yet. Landlord email is not ${h.owner.email}.`,
      field: 'lessorName',
    });
  });

  check(
    'rewrites the wording when the terms change, and only then asks for new signatures',
    async () => {
      const h = await home();
      const { leaseId } = await saved(h);
      await activateLease(h.organizationId, leaseId, client);
      const sent = await sendLeaseForSignature(h.organizationId, leaseId, client);
      const status = async () =>
        (await getLeaseSignStatus(h.organizationId, leaseId, client)).status;
      expect(await status()).toBe('SENT');

      await updateLeaseTerms(h.organizationId, leaseId, terms, client);
      expect(await status()).toBe('SENT');
      expect((await sendLeaseForSignature(h.organizationId, leaseId, client)).id).toBe(sent.id);

      await updateLeaseTerms(
        h.organizationId,
        leaseId,
        { ...terms, monthlyRent: '1650', lateFee: '0', endDate: new Date('2070-06-30') },
        client,
      );
      expect(await status()).toBe('NOT_SENT');
      expect(await wording(leaseId)).toContain('Rent is $1,650.00 per month.');
      expect(await wording(leaseId)).toContain('ends on June 30, 2070.');
      expect(await wording(leaseId)).not.toContain('late fee');
      expect((await sendLeaseForSignature(h.organizationId, leaseId, client)).version).toBe(2);

      // Going back to the same terms gives the same agreement text.
      await updateLeaseTerms(h.organizationId, leaseId, terms, client);
      expect((await sendLeaseForSignature(h.organizationId, leaseId, client)).snapshotHash).toBe(
        sent.snapshotHash,
      );
    },
  );

  check('adds each move-in charge and each month of rent once', async () => {
    const h = await home();
    const { leaseId, draft } = await saved(h, {
      startDate: '2070-05-15',
      monthlyRent: '1850',
      moveInFeeEnabled: true,
      moveInFee: '150',
      template: smallLease([
        {
          id: 'move-in',
          section: 'CLAUSE',
          title: 'Move-in fee',
          body: 'The move-in fee is {{move_in_fee}}.',
          order: 9,
          required: false,
          includeWhen: 'MOVE_IN_FEE',
        },
      ]),
    });
    expect(await findOpenDraft(h.organizationId, { unitId: h.unit.id }, client)).toBe(leaseId);
    const start = () => activateDraftLease(h.organizationId, leaseId, draft, client);
    expect(await start()).toEqual({ ok: true, id: leaseId });
    await expect(start()).rejects.toThrow('no longer open');
    expect(await findOpenDraft(h.organizationId, { unitId: h.unit.id }, client)).toBeNull();

    const today = new Date('2070-06-10T00:00:00Z');
    await ensureRentCharges(h.organizationId, today, client);
    await ensureRentCharges(h.organizationId, today, client);
    const lease = await client.lease.findUniqueOrThrow({
      where: { id: leaseId },
      include: { charges: true },
    });
    expect(
      lease.charges.map((charge) => [charge.description, charge.amount.toString()]).sort(),
    ).toEqual([
      // A partial first period has its own key; recurring rent starts on the next due day.
      [`prorated:${leaseId}:2070-05-15`, '1014.52'],
      [`rent:${leaseId}:2070-06`, '1850'],
      [`setup:deposit:${leaseId}`, '1500'],
      [`setup:move-in-fee:${leaseId}`, '150'],
    ]);
    const { rows } = buildLeaseStatement({
      lease: { ...leaseTerms(lease), nextStart: null },
      charges: lease.charges.map(toLedgerCharge),
      payments: [],
      asOf: today,
    });
    const keys = rows.map((row) => `${row.kind}:${row.description}:${row.dueDate.toISOString()}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  check('charges a renewal only for the part of the deposits that is new', async () => {
    const h = await home();
    const { leaseId } = await saved(h, {
      options: ['auto-renew', 'pets-allowed'],
      petDepositEnabled: true,
      petDeposit: '200',
    });
    await activateLease(h.organizationId, leaseId, client);
    const renew = async (change: Partial<WizardDraft>) => {
      const draft = settle({
        ...(await renewalDraft(h.organizationId, leaseId, client))!,
        ...change,
      });
      const result = await saveLeaseDraft(
        h.organizationId,
        { renewId: leaseId, step: 5, draft },
        client,
      );
      if (!result.ok) throw new Error(JSON.stringify(result));
      expect(
        await activateDraftLease(h.organizationId, result.leaseId, draft, client),
      ).toMatchObject({ ok: true });
      return result.leaseId;
    };
    const renewal = await renew({ monthlyRent: '1550', deposit: '1600' });
    expect(await client.lease.findUniqueOrThrow({ where: { id: renewal } })).toMatchObject({
      startDate: new Date('2071-01-01'),
      endDate: new Date('2071-12-31'),
    });
    expect(await wording(renewal)).toContain('The security deposit is $1,600.00.');
    expect(await wording(renewal)).toContain('The pet deposit is $200.00.');
    expect(await charges(renewal)).toEqual([['DEPOSIT', '100']]);
  });

  check('a renewal takes the rent over from a lease that has gone on month to month', async () => {
    const h = await home();
    const now = new Date();
    const month = (months: number) =>
      new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + months, 1))
        .toISOString()
        .slice(0, 10);
    const { leaseId } = await saved(h, { startDate: month(-15) });
    await activateLease(h.organizationId, leaseId, client);
    expect(await client.lease.findUniqueOrThrow({ where: { id: leaseId } })).toMatchObject({
      term: 'FIXED_THEN_MONTHLY',
    });
    const rent = async (id: string) => {
      await ensureRentCharges(h.organizationId, now, client);
      const rows = await client.charge.findMany({ where: { leaseId: id, kind: 'RENT' } });
      return rows.map(({ dueDate }) => dueDate.toISOString().slice(0, 10));
    };
    expect(await rent(leaseId)).toEqual([month(0)]);

    // It would start with the next rent, but it can be this month's as long as nobody has paid it.
    const renewal = (await renewalDraft(h.organizationId, leaseId, client))!;
    expect(renewal.startDate).toBe(month(now.getUTCDate() === 1 ? 0 : 1));
    const draft = settle({ ...renewal, startDate: month(0) });
    const result = await saveLeaseDraft(
      h.organizationId,
      { renewId: leaseId, step: 5, draft },
      client,
    );
    if (!result.ok) throw new Error(JSON.stringify(result));
    expect(await activateDraftLease(h.organizationId, result.leaseId, draft, client)).toMatchObject(
      { ok: true },
    );
    expect(await rent(leaseId)).toEqual([]);
    expect(await rent(result.leaseId)).toEqual([month(0)]);

    // Without it, the old one goes on.
    await reopenLease(h.organizationId, result.leaseId, 'Olive Owner', client);
    expect(await rent(result.leaseId)).toEqual([]);
    expect(await rent(leaseId)).toEqual([month(0)]);
  });

  /** A lease that has started and, unless told otherwise, is out for signature. */
  async function started(h: Home, change: Partial<WizardDraft> = {}, send = true) {
    const { leaseId, draft } = await saved(h, change);
    await activateLease(h.organizationId, leaseId, client);
    if (send) await sendLeaseForSignature(h.organizationId, leaseId, client);
    return { leaseId, draft };
  }
  const unitStatus = async (h: Home) =>
    (await client.unit.findUniqueOrThrow({ where: { id: h.unit.id } })).status;

  check(
    'takes a sent lease back to a draft, and sends the changed one as a new version',
    async () => {
      const h = await home();
      const { leaseId, draft } = await started(h);
      expect(await unitStatus(h)).toBe('OCCUPIED');
      expect(await canReopen(h.organizationId, leaseId, client)).toBe(true);
      const from = new Date('2072-01-01');
      const comingRent = { [rentKey(leaseId, '2070-02')]: { amount: '0.00', payBy: null } };
      await client.lease.update({
        where: { id: leaseId },
        data: { monthlyFrom: from, comingRent },
      });

      await reopenLease(h.organizationId, leaseId, 'Olive Owner', client);
      expect(await client.lease.findUniqueOrThrow({ where: { id: leaseId } })).toMatchObject({
        status: 'DRAFT',
        eSignStatus: 'NOT_SENT',
        monthlyFrom: null,
        comingRent: null,
      });
      expect(await unitStatus(h)).toBe('VACANT');
      expect(await charges(leaseId)).toEqual([]);
      const agreements = () =>
        client.leaseAgreement.findMany({ where: { leaseId }, orderBy: { version: 'asc' } });
      expect((await agreements()).map((sent) => Boolean(sent.supersededAt))).toEqual([true]);
      expect(await notesOn(client, { leaseId, kind: 'NOTE' })).toMatchObject([
        { actorName: 'Olive Owner', message: 'Back to a draft for changes' },
      ]);
      // It opens in the builder as it was, and says there is a copy to keep.
      expect(await loadLeaseDraft(h.organizationId, leaseId, client)).toMatchObject({
        sent: true,
        draft: { monthlyRent: '1500', lessorName: 'Olive Owner' },
      });
      expect(await deleteLeaseDraft(h.organizationId, leaseId, client)).toMatchObject({
        ok: false,
        reason: 'ineligible',
      });

      const changed = settle({ ...draft, monthlyRent: '1450', deposit: '1450' });
      expect(await activateDraftLease(h.organizationId, leaseId, changed, client)).toMatchObject({
        ok: true,
      });
      await sendLeaseForSignature(h.organizationId, leaseId, client);
      expect(
        (await agreements()).map((sent) => [sent.version, Boolean(sent.supersededAt)]),
      ).toEqual([
        [1, true],
        [2, false],
      ]);
      expect(await charges(leaseId)).toEqual([['DEPOSIT', '1450']]);
      expect(await unitStatus(h)).toBe('OCCUPIED');
    },
  );

  check('takes back this month’s rent and the first partial month with the lease', async () => {
    const h = await home();
    const { leaseId } = await started(h, { startDate: '2070-05-15', monthlyRent: '1850' });
    const june = new Date('2070-06-10T00:00:00Z');
    await ensureRentCharges(h.organizationId, june, client);
    expect((await charges(leaseId)).map(([kind]) => kind).sort()).toEqual([
      'DEPOSIT',
      'RENT',
      'RENT',
    ]);
    expect(await canReopen(h.organizationId, leaseId, client, june)).toBe(true);
    // A month later June's rent is owed, and starting the lease again would not bring it back.
    expect(
      await canReopen(h.organizationId, leaseId, client, new Date('2070-07-10T00:00:00Z')),
    ).toBe(false);
    await reopenLease(h.organizationId, leaseId, 'Olive Owner', client, june);
    expect(await charges(leaseId)).toEqual([]);
  });

  check('leaves a lease alone once something has come of it', async () => {
    const reasons: [string, string, (h: Home, leaseId: string) => Promise<unknown>][] = [
      [
        'a payment',
        'payment activity',
        (h, leaseId) =>
          client.payment.create({
            data: {
              organizationId: h.organizationId,
              leaseId,
              amount: '1500',
              status: 'SUCCEEDED',
              paidAt: new Date(),
            },
          }),
      ],
      [
        'a charge added by hand',
        'payment activity',
        (h, leaseId) =>
          client.charge.create({
            data: {
              organizationId: h.organizationId,
              leaseId,
              kind: 'OTHER',
              amount: '40',
              dueDate: new Date(),
              description: 'Extra key',
            },
          }),
      ],
      [
        'a notice',
        'Notice was given',
        (_, leaseId) =>
          client.lease.update({ where: { id: leaseId }, data: { noticeGivenAt: new Date() } }),
      ],
      [
        'the end of the lease',
        'Only an active lease',
        (h, leaseId) => terminateLease(h.organizationId, leaseId, client),
      ],
      [
        'a renewal',
        'renewal of this lease has been started',
        async (h, leaseId) => {
          const draft = settle((await renewalDraft(h.organizationId, leaseId, client))!);
          return saveLeaseDraft(h.organizationId, { renewId: leaseId, step: 0, draft }, client);
        },
      ],
    ];
    for (const [what, message, happen] of reasons) {
      const h = await home();
      const { leaseId } = await started(h);
      await happen(h, leaseId);
      expect(await canReopen(h.organizationId, leaseId, client), what).toBe(false);
      await expect(
        reopenLease(h.organizationId, leaseId, 'Olive Owner', client),
        what,
      ).rejects.toThrow(message);
      // Refusing leaves everything where it was.
      const lease = await client.lease.findUniqueOrThrow({ where: { id: leaseId } });
      expect(lease.status, what).toBe(what === 'the end of the lease' ? 'TERMINATED' : 'ACTIVE');
      expect((await charges(leaseId)).length, what).toBeGreaterThan(0);
    }
    // Someone else's lease does not exist.
    const [mine, theirs] = [await home(), await home()];
    const { leaseId } = await started(theirs);
    expect(await canReopen(mine.organizationId, leaseId, client)).toBe(false);
    await expect(reopenLease(mine.organizationId, leaseId, 'Olive', client)).rejects.toThrow();
  });

  check('takes a renewal back only while the lease it renews is active', async () => {
    const h = await home();
    const { leaseId } = await started(h, {}, false);
    const draft = settle((await renewalDraft(h.organizationId, leaseId, client))!);
    const renewal = await saveLeaseDraft(
      h.organizationId,
      { renewId: leaseId, step: 5, draft },
      client,
    );
    if (!renewal.ok) throw new Error(JSON.stringify(renewal));
    await activateDraftLease(h.organizationId, renewal.leaseId, draft, client);
    expect(await canReopen(h.organizationId, renewal.leaseId, client)).toBe(true);
    await client.lease.update({ where: { id: leaseId }, data: { status: 'ENDED' } });
    await expect(
      reopenLease(h.organizationId, renewal.leaseId, 'Olive Owner', client),
    ).rejects.toThrow('The lease it renews has ended.');
    await client.lease.update({ where: { id: leaseId }, data: { status: 'ACTIVE' } });
    await reopenLease(h.organizationId, renewal.leaseId, 'Olive Owner', client);
    // The lease it renews still lives there.
    expect(await unitStatus(h)).toBe('OCCUPIED');
  });

  check('discards a draft that was sent before without losing the sent copy', async () => {
    const h = await home();
    const { leaseId } = await started(h);
    await reopenLease(h.organizationId, leaseId, 'Olive Owner', client);
    await terminateLease(h.organizationId, leaseId, client);
    const discarded = await client.lease.findUniqueOrThrow({ where: { id: leaseId } });
    expect(discarded.status).toBe('TERMINATED');
    // Nobody lived there under it, whatever its dates say.
    expect(neverStarted(discarded)).toBe(true);
    expect(await client.leaseAgreement.count({ where: { leaseId } })).toBe(1);
    // One that was never sent is deleted instead.
    const other = await saved(h, { unitId: h.otherUnit.id });
    await expect(terminateLease(h.organizationId, other.leaseId, client)).rejects.toThrow();
  });

  check(
    'changes the terms of a lease marked signed, which has nothing to be signed again',
    async () => {
      const h = await home();
      const { leaseId } = await started(h, {}, false);
      await client.lease.update({ where: { id: leaseId }, data: { eSignStatus: 'SIGNED' } });
      const before = await wording(leaseId);
      await updateLeaseTerms(h.organizationId, leaseId, { ...terms, monthlyRent: '1650' }, client);
      const lease = await client.lease.findUniqueOrThrow({ where: { id: leaseId } });
      expect([lease.eSignStatus, Number(lease.monthlyRent)]).toEqual(['SIGNED', 1650]);
      // It stays as somebody signed it.
      expect(await wording(leaseId)).toEqual(before);
    },
  );

  check('keeps the agreement when its template was deleted meanwhile', async () => {
    const h = await home();
    const { leaseId } = await saved(h);
    await activateLease(h.organizationId, leaseId, client);
    expect(await client.lease.findUniqueOrThrow({ where: { id: leaseId } })).toMatchObject({
      templateId: null,
      templateVersion: null,
    });
    expect(await wording(leaseId)).toContain('Rent is $1,500.00 per month.');
  });

  check('reads agreements sent before with the same hash', async () => {
    await createOldLeases(client);
    const send = (leaseId: string) =>
      sendLeaseForSignature(oldLease.organizationId, leaseId, client);
    // Worked out by the version that sent them.
    expect((await send(oldLease.withTemplate)).snapshotHash).toBe(
      'aa522245aa22f03b5330455a090030c743cb85a86504c67356d3b169f4ae6a56',
    );
    expect((await send(oldLease.withoutTemplate)).snapshotHash).toBe(
      'f2ab36fe3ac640513ffbd47ce86819e1af5676b0dc3f504fc400667abd87a5d8',
    );
    for (const leaseId of [oldLease.withTemplate, oldLease.withoutTemplate])
      expect((await getLeaseSignStatus(oldLease.organizationId, leaseId, client)).status).toBe(
        'SENT',
      );
  });
});
