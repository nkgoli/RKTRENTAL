import { afterAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { getLeaseSignStatus, sendLeaseForSignature, signingProblem } from '@/lib/esign/service';
import { settle } from '@/lib/lease-create/draft-model';
import {
  activateDraftLease,
  findOpenDraft,
  loadLeaseDraft,
  saveLeaseDraft,
} from '@/lib/lease-create/drafts';
import { startingFees } from '@/lib/lease-create/fees';
import { newLeaseDraft, renewalDraft } from '@/lib/lease-create/start';
import type { WizardDraft } from '@/lib/lease-create/types';
import { activateLease, updateLeaseTerms } from '@/lib/leases/service';
import { ensureRentCharges } from '@/lib/ledger';
import { buildLeaseStatement } from '@/lib/ledger/statement';
import { leaseTerms, toLedgerCharge } from '@/lib/ledger/store';
import { smallLease } from '../lease-create/small-lease';
import { createOldLeases, oldLease } from './old-lease';
import { rolledBack } from './rolled-back';

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('from a draft to a sent lease', () => {
  const database = new PrismaClient();
  let client = database;
  const check = (name: string, run: () => Promise<void>) =>
    it(name, () =>
      rolledBack(database, async (inner) => {
        client = inner;
        await run();
      }),
    );

  async function home({ state = 'TX', listedRent = '1500.00' } = {}) {
    const suffix = randomUUID();
    const organizationId = `flow-${suffix}`;
    await client.organization.create({ data: { id: organizationId, name: 'Harbor Homes LLC' } });
    const user = (role: 'OWNER' | 'TENANT', name: string) =>
      client.user.create({
        data: { organizationId, role, name, email: `${role}-${suffix}@example.test`.toLowerCase() },
      });
    const owner = await user('OWNER', 'Olive Owner');
    const account = await user('TENANT', 'Tom Tenant');
    const tenant = await client.tenant.create({
      data: { organizationId, userId: account.id, name: account.name, email: account.email },
    });
    const property = await client.property.create({
      data: {
        organizationId,
        ownerId: owner.id,
        name: 'Test Oaks',
        type: 'MULTI_UNIT',
        street: '1 Test St',
        city: 'Austin',
        state,
        postalCode: '78701',
        yearBuilt: 1990,
      },
    });
    const unit = (number: string) =>
      client.unit.create({ data: { organizationId, propertyId: property.id, number, listedRent } });
    return {
      organizationId,
      owner,
      tenant,
      property,
      unit: await unit('1'),
      otherUnit: await unit('2'),
    };
  }
  type Home = Awaited<ReturnType<typeof home>>;

  /** A finished draft on the small test lease, saved the way the builder saves it. */
  async function saved(h: Home, change: Partial<WizardDraft> = {}) {
    const draft = settle({
      ...(await newLeaseDraft(h.organizationId, { unitId: h.unit.id, tenant: h.tenant }, client)),
      template: smallLease(),
      ...startingFees(smallLease(), 'TX', '1500'),
      startDate: '2070-01-01',
      lessorAddress: '100 Main Street',
      ...change,
    });
    const result = await saveLeaseDraft(h.organizationId, { step: 5, draft }, client);
    if (!result.ok) throw new Error(JSON.stringify(result));
    return { draft, leaseId: result.leaseId, savedAt: result.savedAt };
  }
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
        { unitId: h.unit.id, tenant: h.tenant },
        client,
      );
      expect(first).toMatchObject({
        flow: 2,
        monthlyRent: '1500',
        deposit: '1500',
        propertyAddress: '1 Test St, Unit 1, Austin, TX 78701',
        propertyState: 'TX',
        tenantNames: 'Tom Tenant',
        lessorName: 'Harbor Homes LLC',
        lessorEmail: h.owner.email,
        options: ['auto-renew'],
        lateFeeEnabled: true,
      });
      expect(first.template?.items.length).toBeGreaterThan(20);
      await saved(h, {
        lessorName: 'Olive Owner',
        lessorPhone: '555 0100',
        landlordUtilities: ['Water'],
      });
      expect(
        await newLeaseDraft(h.organizationId, { unitId: h.otherUnit.id }, client),
      ).toMatchObject({
        lessorName: 'Olive Owner',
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
    expect(await wording(leaseId)).toContain('Harbor Homes LLC rents 1 Test St, Unit 1');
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
    expect((await problem())?.message).toBe('Tom Tenant can’t sign online yet. No tenant account.');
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
      lease: leaseTerms(lease),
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
