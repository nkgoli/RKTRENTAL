import { randomUUID } from 'node:crypto';
import { PrismaClient, type Prisma } from '@prisma/client';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { completeInvitation } from '@/lib/applications/invitations';
import { invitationLink } from '@/lib/applications/invitation-policy';
import { chooseApplicant, leaseForChosen, saveRules } from '@/lib/leasing/applicants';
import { invitePerson } from '@/lib/leasing/invite';
import type { ReminderTransport } from '@/lib/notifications/reminder-transport';
import { decideOn, orderReport, recordReport } from '@/lib/screening/review';
import { createHome } from './home';
import { rolledBack } from './rolled-back';

const now = new Date('2026-12-24T15:00:00.000Z');
const env = {
  APPLICATIONS_INVITATION_SECRET: 'synthetic-invitation-secret-at-least-32-characters',
  APPLICATIONS_PUBLIC_ORIGIN: 'https://applications.example.test',
  ROCKETRENTAL_SANDBOX: 'true',
};

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('choosing the next tenants', () => {
  const database = new PrismaClient();
  let client = database;
  const check = (name: string, run: () => Promise<void>) =>
    it(
      name,
      () =>
        rolledBack(database, async (inner) => {
          client = inner;
          await run();
        }),
      30_000,
    );
  afterAll(() => database.$disconnect());

  /** A home at $1,500 a month, and people who want it. */
  async function applied() {
    const h = await createHome(client);
    const { organizationId } = h;
    const actor = { role: 'MANAGER', organizationId, subjectId: 'manager' } as const;
    const apply = async (data: Partial<Prisma.ApplicationUncheckedCreateInput> = {}) =>
      (
        await client.application.create({
          data: {
            organizationId,
            unitId: h.unit.id,
            applicantName: 'Elena Vargas',
            applicantEmail: `elena-${randomUUID()}@example.test`,
            appliedAt: new Date('2026-12-20T10:00:00.000Z'),
            ...data,
          },
        })
      ).id;
    const report = (
      id: string,
      facts: Partial<Parameters<typeof recordReport>[2]> = {},
      at = now,
    ) =>
      recordReport(
        actor,
        id,
        { income: null, credit: 742, background: null, evictions: null, agreed: true, ...facts },
        { client, now: at },
      );
    return {
      ...h,
      actor,
      apply,
      report,
      choose: (id: string, chosen = true) => chooseApplicant(actor, id, chosen, { client, now }),
      see: (id: string) =>
        client.application.findUniqueOrThrow({
          where: { id },
          include: { consents: true, reports: { orderBy: { createdAt: 'desc' } } },
        }),
    };
  }

  check('writes down a report that was made outside the app', async () => {
    const h = await applied();
    const id = await h.apply();
    const refused = (facts: Parameters<typeof h.report>[1]) =>
      h.report(id, facts).then(
        () => null,
        ({ field, message }) => [field, message],
      );
    expect(await refused({ credit: 299 })).toEqual(['credit', 'Enter a score from 300 to 850.']);
    expect(await refused({ credit: null })).toEqual([undefined, 'Enter what the report says.']);
    expect(await refused({ agreed: false })).toEqual(['agreed', 'They have to agree to it first.']);
    expect(await h.see(id)).toMatchObject({ status: 'SUBMITTED', consents: [], reports: [] });

    await h.report(id, { income: '5200.00', background: 'clear' });
    const seen = await h.see(id);
    expect(seen).toMatchObject({
      status: 'REVIEW',
      consents: [{ provider: 'outside', consentVersion: 'Outside the app' }],
      reports: [
        {
          provider: 'outside',
          status: 'complete',
          recordedById: 'manager',
          summary: { creditScore: 742, background: 'clear' },
        },
      ],
    });
    expect(Number(seen.monthlyIncome)).toBe(5200);

    // Put right: the newest counts, and nobody has to agree a second time.
    await h.report(id, { credit: 688, agreed: false }, new Date(now.getTime() + 60_000));
    const { reports, consents } = await h.see(id);
    expect(reports.map(({ summary }) => summary)).toEqual([
      { creditScore: 688 },
      { creditScore: 742, background: 'clear' },
    ]);
    expect(consents).toHaveLength(1);

    await expect(
      recordReport(
        { organizationId: 'another', subjectId: 'x' },
        id,
        { income: null, credit: 700, background: null, evictions: null, agreed: true },
        { client },
      ),
    ).rejects.toThrow('Application not found');
  });

  check('orders a report where the applicant has agreed to that', async () => {
    vi.stubEnv('ROCKETRENTAL_SANDBOX', 'true');
    try {
      const h = await applied();
      const id = await h.apply();
      await expect(orderReport(h.organizationId, id, client)).rejects.toThrow('consent');
      // A report from elsewhere is no order to a provider.
      await h.report(id);
      await expect(orderReport(h.organizationId, id, client)).rejects.toThrow('consent');
      await client.screeningConsent.create({
        data: {
          organizationId: h.organizationId,
          applicationId: id,
          provider: 'mock',
          consentVersion: '1',
          consentedAt: new Date('2026-12-21T10:00:00.000Z'),
        },
      });
      await orderReport(h.organizationId, id, client);
      expect(await h.see(id)).toMatchObject({
        status: 'REVIEW',
        reports: expect.arrayContaining([
          expect.objectContaining({
            provider: 'mock',
            status: 'complete',
            summary: { creditScore: 742, background: 'clear', eviction: 'clear' },
          }),
        ]),
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  check('chooses a couple by what they earn together, and takes it back', async () => {
    const h = await applied();
    await saveRules(h.organizationId, { incomeTimes: 3, credit: 650 }, client);
    const elena = await h.apply();
    const tom = await h.apply({ applicantName: 'Tom Ashby' });
    await expect(h.choose(elena)).rejects.toThrow('no screening report');
    await h.report(elena, { income: '2800.00' });
    await h.report(tom, { income: '1700.00', credit: 690 });

    await h.choose(elena);
    // $2,800 is less than three times $1,500; together they have enough.
    expect(await h.see(elena)).toMatchObject({
      status: 'APPROVED',
      decisionReason: 'criteria-exception',
      decidedBy: 'manager',
      decidedAt: now,
    });
    await h.choose(tom);
    const reasons = async () =>
      Promise.all([elena, tom].map(async (id) => (await h.see(id)).decisionReason));
    expect(await reasons()).toEqual(['criteria-met', 'criteria-met']);
    // Once more changes nothing.
    await h.choose(tom);

    await h.choose(tom, false);
    expect(await reasons()).toEqual(['criteria-exception', null]);
    expect(await h.see(tom)).toMatchObject({ status: 'REVIEW', decidedAt: null, decidedBy: null });
    await h.choose(tom);
    expect(await reasons()).toEqual(['criteria-met', 'criteria-met']);
  });

  check('writes the lease of those who were chosen', async () => {
    const h = await applied();
    const elena = await h.apply({ phone: '(512) 555-0100', moveInDate: new Date('2027-02-01') });
    const tom = await h.apply({
      applicantName: 'Tom Tenant',
      applicantEmail: h.tenant.email!,
      moveInDate: new Date('2027-01-15'),
    });
    const write = (known = {}) =>
      leaseForChosen(h.actor, h.unit.id, known, { client, now }) as Promise<{
        href?: string;
        ask?: unknown;
      }>;
    await expect(write()).rejects.toThrow('Nobody is chosen any more');
    for (const id of [elena, tom]) {
      await h.report(id);
      await h.choose(id);
    }
    // His address is a tenant's already.
    expect(await write()).toMatchObject({
      ask: { application: tom, name: 'Tom Tenant', tenant: { id: h.tenant.id } },
    });
    const { href } = await write({ [tom]: h.tenant.id });
    const query = new URL(href!, 'https://app.example').searchParams;
    const { promotedTenantId } = await h.see(elena);
    expect(query.getAll('tenant').sort()).toEqual([promotedTenantId, h.tenant.id].sort());
    expect(query.get('unit')).toBe(h.unit.id);
    expect(query.get('from')).toBe('2027-01-15');
    expect(await client.tenant.findUnique({ where: { id: promotedTenantId! } })).toMatchObject({
      name: 'Elena Vargas',
      phone: '(512) 555-0100',
    });

    // Not after all: they stay in the contacts, and somebody else can be chosen.
    await h.choose(elena, false);
    expect(await h.see(elena)).toMatchObject({ status: 'REVIEW', promotedTenantId: null });
    expect(await client.tenant.count({ where: { id: promotedTenantId! } })).toBe(1);
  });

  check('leaves out whoever was chosen for an earlier lease', async () => {
    const h = await applied();
    const before = await h.apply({ appliedAt: new Date('2025-11-01') });
    await h.report(before);
    await h.choose(before);
    await client.lease.create({
      data: {
        organizationId: h.organizationId,
        unitId: h.unit.id,
        startDate: new Date('2025-12-01'),
        endDate: new Date('2026-11-30'),
        monthlyRent: '1500',
        deposit: '0',
        status: 'ENDED',
      },
    });
    await expect(leaseForChosen(h.actor, h.unit.id, {}, { client, now })).rejects.toThrow(
      'Nobody is chosen any more',
    );
  });

  check('keeps to reasons that fit the decision', async () => {
    const h = await applied();
    const id = await h.apply();
    await h.report(id);
    await expect(
      decideOn(h.actor, id, 'APPROVED', 'credit-below-criteria', { client, now }),
    ).rejects.toThrow('reason');
    await decideOn(h.actor, id, 'DECLINED', 'credit-below-criteria', { client, now });
    await expect(h.report(id)).rejects.toThrow('decided already');
    await expect(h.choose(id)).rejects.toThrow('no screening report');
  });

  check('asks somebody to apply, and takes what they say about themselves', async () => {
    const h = await applied();
    const send = vi.fn<ReminderTransport['send']>(async () => ({ status: 'ACCEPTED' }));
    const invite = (person: { name?: string; email?: string; requestKey?: string }) =>
      invitePerson(
        h.actor,
        {
          unitId: h.unit.id,
          name: 'Mei Lin',
          email: 'mei@example.test',
          requestKey: randomUUID(),
          ...person,
        },
        { client, env, transport: async () => ({ name: 'smtp', send }) },
      );
    await expect(invite({ name: 'M' })).rejects.toMatchObject({ field: 'name' });
    await expect(invite({ email: 'mei' })).rejects.toMatchObject({ field: 'email' });
    const requestKey = randomUUID();
    const { id, mail } = await invite({ requestKey });
    expect(mail).toBe('sent');
    // The same click arriving twice sends one email.
    expect(await invite({ requestKey })).toEqual({ id, mail });
    expect(send).toHaveBeenCalledTimes(1);
    // Too soon for her, but not for the next person, though the form is the same one.
    await expect(invite({})).rejects.toThrow('Wait a minute');
    const other = await invite({ requestKey, name: 'Ivo Park', email: 'ivo@example.test' });
    expect(other.id).not.toBe(id);
    expect(send).toHaveBeenCalledTimes(2);

    // Its link had run out: asked again, she gets one that works.
    await client.applicationInvitation.update({
      where: { id },
      data: { expiresAt: new Date('2020-01-01') },
    });
    expect((await invite({})).id).toBe(id);
    expect(send).toHaveBeenCalledTimes(3);

    const row = await client.applicationInvitation.findUniqueOrThrow({ where: { id } });
    const token = invitationLink(row.tokenCipher, env).split('/').pop();
    const facts = { phone: '512 555 0199', monthlyIncome: '$5,200', moveInDate: '2027-01-20' };
    const complete = (data: object) =>
      completeInvitation(
        { token, fullName: 'Mei Lin', ...facts, confirmed: true, intent: 'submit', ...data },
        client,
      );
    await complete({ intent: 'save', monthlyIncome: '5200 or so' });
    expect((await client.applicationInvitation.findUniqueOrThrow({ where: { id } })).draft).toEqual(
      { ...facts, monthlyIncome: '5200 or so' },
    );
    for (const wrong of [
      { monthlyIncome: '5200 or so' },
      { phone: 'none' },
      { moveInDate: '2027-02-30' },
      { fullName: 'M' },
      { confirmed: false },
    ])
      await expect(complete(wrong)).rejects.toMatchObject({ field: Object.keys(wrong)[0] });
    // What is missing is asked for from the top of the form to its end.
    const blank: Record<string, unknown> = {
      ...{ phone: '', moveInDate: '', monthlyIncome: '' },
      confirmed: false,
    };
    for (const field of Object.keys(blank)) {
      await expect(complete(blank)).rejects.toMatchObject({ field });
      delete blank[field];
    }
    await complete({});
    const application = await client.application.findFirstOrThrow({
      where: { applicantEmail: 'mei@example.test' },
    });
    expect(application).toMatchObject({
      phone: '512 555 0199',
      moveInDate: new Date('2027-01-20'),
    });
    expect(Number(application.monthlyIncome)).toBe(5200);
    await expect(invite({})).rejects.toThrow('applied for this home already');
  });
});
