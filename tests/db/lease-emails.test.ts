import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { User } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { acceptInvite, landingPage } from '@/lib/auth/accounts';
import type { AuthSession } from '@/lib/auth/session';
import { connect } from '@/lib/db/connect';
import { emailEveryoneSigned, emailSigners, signerMails } from '@/lib/esign/notify';
import {
  readSigningAgreement,
  sendLeaseForSignature,
  SIGNATURE_CONSENT_VERSION,
  signingProblem,
  submitLeaseSignature,
} from '@/lib/esign/service';
import { emailProblem } from '@/lib/esign/signers';
import { leaseAgreements } from '@/components/lease-signing/LeaseAgreementList';
import { activateLease, terminateLease } from '@/lib/leases/service';
import { updateLeaseTerms } from '@/lib/leases/terms';
import type { OpenChannel } from '@/lib/mail/channel';
import type { TransportMessage, TransportResult } from '@/lib/notifications/reminder-transport';
import { updateTenant } from '@/lib/tenants/service';
import { createDraft, createHome } from './home';
import { rolledBack } from './rolled-back';

const origin = 'https://rentals.example';
const sandbox: OpenChannel = {
  mode: 'sandbox',
  origin,
  transport: { name: 'mock', send: vi.fn() },
};
/** A mail server that answers the same to everything, and remembers what it was given. */
const server = (result: TransportResult) => {
  const send = vi.fn<(message: TransportMessage) => Promise<TransportResult>>(async () => result);
  return { channel: { mode: 'live', origin, transport: { name: 'smtp', send } } as const, send };
};

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('emails about a lease', () => {
  const database = connect();
  let client = database;
  let files: string;
  const check = (name: string, run: () => Promise<void>) =>
    it(
      name,
      () =>
        rolledBack(database, async (inner) => {
          client = inner;
          await run();
        }),
      20_000,
    );
  beforeAll(async () => {
    files = await mkdtemp(path.join(tmpdir(), 'lease-emails-'));
    vi.stubEnv('STORAGE_DRIVER', 'local');
    vi.stubEnv('STORAGE_LOCAL_DIR', files);
    vi.stubEnv('ROCKETRENTAL_AUTH_SECRET', 'disposable-test-only-invite-signing-secret');
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await rm(files, { recursive: true, force: true });
    await database.$disconnect();
  });

  /** A running lease for Tom, who has a login, and Ana, who has none. Olive never opened hers. */
  async function running({ managerOwns = false } = {}) {
    const h = await createHome(client);
    const { organizationId } = h;
    const suffix = randomUUID().slice(0, 8);
    const manager = await client.user.create({
      data: {
        organizationId,
        role: 'MANAGER',
        name: 'Morgan',
        email: `morgan-${suffix}@example.test`,
        passwordHash: 'scrypt$hash',
      },
    });
    await client.user.update({
      where: { id: h.account.id },
      data: { passwordHash: 'scrypt$hash' },
    });
    if (managerOwns)
      await client.property.update({
        where: { id: h.property.id },
        data: { ownerId: manager.id },
      });
    const ana = await client.tenant.create({
      data: { organizationId, name: 'Ana', email: `ana-${suffix}@example.test` },
    });
    const { leaseId } = await createDraft(client, h, {
      tenantIds: [h.tenant.id, ana.id],
      primaryTenantId: h.tenant.id,
    });
    await activateLease(organizationId, leaseId, client);
    const sender = {
      organizationId,
      subjectId: manager.id,
      name: manager.name,
      email: manager.email,
    };
    return {
      ...h,
      ana: { ...ana, email: ana.email! },
      manager,
      leaseId,
      send: () =>
        sendLeaseForSignature(organizationId, leaseId, client, {
          sentById: manager.id,
          invites: true,
        }),
      email: (channel: OpenChannel = sandbox, seconds = 0) =>
        emailSigners(sender, leaseId, channel, { client, now: Date.now() + seconds * 1000 }),
      mails: (recipient?: string) =>
        client.emailDelivery.findMany({
          where: { organizationId, recipient },
          orderBy: { sentAt: 'asc' },
        }),
    };
  }
  type Running = Awaited<ReturnType<typeof running>>;
  const states = (emailed: Awaited<ReturnType<Running['email']>>) =>
    Object.fromEntries(emailed.map(({ name, mail, problem }) => [name, problem ?? mail?.state]));
  const session = async (id: string): Promise<AuthSession> => {
    const user = await client.user.findUniqueOrThrow({ where: { id }, include: { tenant: true } });
    return {
      subjectId: user.id,
      organizationId: user.organizationId,
      authVersion: user.updatedAt.getTime(),
      email: user.email,
      name: user.name,
      role: user.role as AuthSession['role'],
      tenantId: user.tenant?.id,
      issuedAt: Math.floor(Date.now() / 1000),
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
    };
  };
  const sign = async (user: Pick<User, 'id'>, leaseId: string) => {
    const as = await session(user.id);
    const sent = await readSigningAgreement(as, leaseId, client);
    return submitLeaseSignature(
      as,
      leaseId,
      {
        agreementId: sent.id,
        snapshotHash: sent.snapshotHash,
        fullName: as.name,
        email: as.email,
        phone: '+1 415 555 0123',
        consent: true,
        consentVersion: SIGNATURE_CONSENT_VERSION,
      },
      client,
    );
  };

  check('come with a login for whoever has none, straight to the lease', async () => {
    const r = await running();
    const problem = (invites: boolean) =>
      signingProblem(r.organizationId, r.leaseId, client, { invites });
    // Nobody would get the link to a new login, so without email it stops here.
    expect(await problem(false)).toEqual({
      message: 'Ana can’t sign online yet. No login.',
      field: 'tenantIds',
    });
    expect(await problem(true)).toBeNull();
    const sent = await r.send();
    expect(sent.signers.map(({ name }) => name).sort()).toEqual([
      'Ana',
      'Olive Owner',
      'Tom Tenant',
    ]);
    const emailed = await r.email();
    expect(states(emailed)).toEqual({ Ana: 'kept', 'Olive Owner': 'kept', 'Tom Tenant': 'kept' });
    expect(emailProblem(emailed)).toBeNull();
    expect(emailed.find(({ name }) => name === 'Olive Owner')?.tenantId).toBeNull();
    expect(emailed.find(({ name }) => name === 'Ana')?.tenantId).toBe(r.ana.id);

    const [ana] = await r.mails(r.ana.email);
    expect(ana).toMatchObject({ kind: 'LEASE_SIGN', status: 'RECORDED' });
    expect(ana.subject).toBe('Your lease for Test Oaks · Unit 1 is ready to sign');
    const [, token, leaseId] = /\/welcome\/([\w.-]+)\?lease=([\w-]+)/.exec(ana.body)!;
    expect(leaseId).toBe(r.leaseId);
    const identity = await acceptInvite(token, 'long enough secret', { client });
    expect(await landingPage(identity!, leaseId, client)).toBe(`/sign/leases/${r.leaseId}`);
    // Lost link or not, signing in brings them to it as well.
    expect(await landingPage(identity!, '', client)).toBe(`/sign/leases/${r.leaseId}`);
    expect((await sign({ id: identity!.subjectId }, r.leaseId)).status).toBe('PARTIALLY_SIGNED');

    // Tom has a login, so his link opens nothing by itself.
    const [tom] = await r.mails(r.tenant.email!);
    expect(tom.body).toContain(`${origin}/sign/leases/${r.leaseId}`);
    expect(tom.body).toContain(`Sign in with ${r.tenant.email}.`);
    expect(tom.body).not.toContain('/welcome/');
    const [olive] = await r.mails(r.owner.email);
    expect(olive.body).toContain('/welcome/');
    expect(olive.body).toContain('Tenant: ');
  });

  check('do not go to whoever is sending the lease', async () => {
    // A small landlord signs for themselves.
    const r = await running({ managerOwns: true });
    await r.send();
    expect(Object.keys(states(await r.email())).sort()).toEqual(['Ana', 'Tom Tenant']);
    expect(await r.mails(r.manager.email)).toEqual([]);
  });

  check('remind only who has not signed, and not every minute', async () => {
    const r = await running();
    const agreement = await r.send();
    await r.email();
    expect(states(await r.email())).toEqual({
      Ana: 'Just sent. Try again in a minute.',
      'Olive Owner': 'Just sent. Try again in a minute.',
      'Tom Tenant': 'Just sent. Try again in a minute.',
    });
    expect(await r.mails()).toHaveLength(3);
    await sign(r.account, r.leaseId);
    expect(states(await r.email(sandbox, 90))).toEqual({ Ana: 'kept', 'Olive Owner': 'kept' });
    const [first, second] = await r.mails(r.ana.email);
    expect(second.subject).toBe('Reminder: your lease for Test Oaks · Unit 1 is ready to sign');
    const parties = await client.leaseAgreementParty.findMany({
      where: { agreementId: agreement.id },
    });
    const shown = await signerMails(
      r.organizationId,
      { id: agreement.id, leaseId: r.leaseId, parties },
      client,
    );
    const party = parties.find(({ expectedName }) => expectedName === 'Ana')!;
    expect([first.id, second.id]).toContain(shown[party.id].id);
    expect(Object.keys(shown)).toHaveLength(3);
  });

  check('say when a changed lease replaces the one before', async () => {
    const r = await running();
    await r.send();
    await r.email();
    await updateLeaseTerms(
      r.organizationId,
      r.leaseId,
      {
        startDate: new Date('2070-01-01'),
        endDate: new Date('2070-12-31'),
        monthlyRent: '1650',
        deposit: '1500',
        lateFee: '75',
        graceDays: 5,
      },
      client,
    );
    await r.send();
    // A new version may go out at once: there is something new to say.
    expect(states(await r.email())).toMatchObject({ Ana: 'kept', 'Tom Tenant': 'kept' });
    expect((await r.mails(r.ana.email)).map(({ subject }) => subject)).toEqual([
      'Your lease for Test Oaks · Unit 1 is ready to sign',
      'Your updated lease for Test Oaks · Unit 1 is ready to sign',
    ]);
  });

  check('tell what a mail server refused, and can be tried again at once', async () => {
    const r = await running();
    await r.send();
    const down = server({ status: 'FAILED', errorCode: 'SMTP_ERROR' });
    const failed = await r.email(down.channel);
    expect(states(failed)).toEqual({
      Ana: 'failed',
      'Olive Owner': 'failed',
      'Tom Tenant': 'failed',
    });
    expect(emailProblem(failed)).toMatch(/^The email to .+ failed\.$/);

    const up = server({ status: 'ACCEPTED', providerId: '<id>' });
    expect(states(await r.email(up.channel))).toEqual({
      Ana: 'sent',
      'Olive Owner': 'sent',
      'Tom Tenant': 'sent',
    });
    const [message] = up.send.mock.calls
      .map(([sent]) => sent)
      .filter(({ recipient }) => recipient === r.ana.email);
    // They never got the first one, so this does not remind them of it.
    expect(message.subject).toBe('Your lease for Test Oaks · Unit 1 is ready to sign');
    expect(message).toMatchObject({ senderName: 'Harbor Homes LLC', replyTo: r.manager.email });
    expect(message.html).toContain('/welcome/');
    // What is kept of a real email lets nobody in.
    for (const mail of await r.mails()) {
      expect(mail.html).toBeNull();
      expect(mail.body).not.toContain('/welcome/');
    }
  });

  check('go again only to whoever was not reached', async () => {
    const r = await running();
    await r.send();
    const send = vi.fn(async ({ recipient }: TransportMessage) =>
      recipient === r.ana.email
        ? { status: 'FAILED' as const, errorCode: 'SMTP_RECIPIENT' }
        : { status: 'ACCEPTED' as const },
    );
    const channel: OpenChannel = { mode: 'live', origin, transport: { name: 'smtp', send } };
    const first = await r.email(channel);
    expect(states(first)).toEqual({ Ana: 'failed', 'Olive Owner': 'sent', 'Tom Tenant': 'sent' });
    expect(emailProblem(first)).toBe(
      'The email to Ana failed. The mail server refused the address.',
    );

    // The others heard a moment ago, and their turn to be reminded has not come.
    const { channel: up, send: sent } = server({ status: 'ACCEPTED' });
    const second = await r.email(up);
    expect(sent.mock.calls.map(([{ recipient }]) => recipient)).toEqual([r.ana.email]);
    expect(states(second)).toEqual({ Ana: 'sent', 'Olive Owner': 'sent', 'Tom Tenant': 'sent' });
    expect(second.filter(({ before }) => before).map(({ name }) => name)).toHaveLength(2);
    expect(emailProblem(second)).toBeNull();

    // Everyone has it now, so the next one reminds them all.
    sent.mockClear();
    await r.email(up, 90);
    expect(sent.mock.calls.every(([{ subject }]) => subject.startsWith('Reminder:'))).toBe(true);
    expect(sent).toHaveBeenCalledTimes(3);
  });

  check('tell everyone once it is signed, and leave it open to them', async () => {
    const r = await running();
    const agreement = await r.send();
    const ana = await client.user.findFirstOrThrow({ where: { email: r.ana.email } });
    const done = () => emailEveryoneSigned(r.organizationId, agreement.id, sandbox, { client });
    await sign(r.owner, r.leaseId);
    await sign(r.account, r.leaseId);
    await done();
    expect(await r.mails()).toEqual([]);

    expect((await sign(ana, r.leaseId)).status).toBe('SIGNED');
    await done();
    const mails = await r.mails();
    expect(mails.map(({ recipient }) => recipient).sort()).toEqual(
      [ana.email, r.owner.email, r.manager.email, r.tenant.email!].sort(),
    );
    const to = (email: string) => mails.find(({ recipient }) => recipient === email)!;
    expect(to(ana.email).body).toContain(`${origin}/sign/leases/${r.leaseId}`);
    expect(to(r.manager.email).body).toContain(`${origin}/leases/${r.leaseId}`);
    expect(to(r.manager.email).subject).toBe('The lease for Test Oaks · Unit 1 is signed');
    // Nobody is left to remind.
    expect(await r.email(sandbox, 90)).toEqual([]);

    // A new address later on takes nothing away from what they signed.
    await updateTenant(
      r.organizationId,
      r.ana.id,
      {
        name: 'Ana Maria',
        email: `new-${r.ana.email}`,
        phone: null,
        emailRemindersEnabled: true,
        smsRemindersEnabled: false,
        emergencyContactName: null,
        emergencyContactPhone: null,
        emergencyContactRelationship: null,
      } as Parameters<typeof updateTenant>[2],
      client,
    );
    const later = await readSigningAgreement(await session(ana.id), r.leaseId, client);
    expect(later).toMatchObject({ status: 'SIGNED', id: agreement.id });
  });

  check('reach the helper who sent it, who can’t sign for the landlord', async () => {
    const r = await running();
    const { organizationId } = r;
    const hope = await client.user.create({
      data: {
        organizationId,
        role: 'HELPER',
        areas: ['LEASING'],
        name: 'Hope',
        email: `hope-${randomUUID().slice(0, 8)}@example.test`,
        passwordHash: 'scrypt$hash',
      },
    });
    const agreement = await sendLeaseForSignature(organizationId, r.leaseId, client, {
      sentById: hope.id,
      invites: true,
    });
    // They read what they sent. Whoever owns the home signs it.
    const read = async () => readSigningAgreement(await session(hope.id), r.leaseId, client);
    expect((await read()).id).toBe(agreement.id);
    await expect(sign(hope, r.leaseId)).rejects.toMatchObject({ status: 404 });
    await expect(sign(r.manager, r.leaseId)).rejects.toMatchObject({ status: 404 });
    const ana = await client.user.findFirstOrThrow({ where: { email: r.ana.email } });
    for (const one of [r.owner, r.account, ana]) await sign(one, r.leaseId);

    const works = (area: string) =>
      client.$executeRaw`UPDATE "User" SET areas = ARRAY[${area}]::"Area"[] WHERE id = ${hope.id}`;
    const told = async () => {
      // As if nobody had been written to: the same email twice would end this transaction.
      await client.emailDelivery.deleteMany({ where: { organizationId } });
      await emailEveryoneSigned(organizationId, agreement.id, sandbox, { client });
      return (await r.mails(hope.email)).map(({ body }) => body);
    };
    // Leases are somebody else's work by now.
    await works('MONEY');
    expect(await told()).toEqual([]);
    await expect(read()).rejects.toMatchObject({ status: 404 });
    await works('LEASING');
    expect(await told()).toEqual([expect.stringContaining(`${origin}/leases/${r.leaseId}`)]);
  });

  check('stop when the lease is called off, and nobody is asked to sign it', async () => {
    const r = await running();
    await r.send();
    const rows = async () =>
      (await leaseAgreements(await session(r.account.id), client)).map(({ lease, state }) => [
        lease.id,
        state?.label,
        state?.action,
        Boolean(state?.open),
      ]);
    expect(await rows()).toEqual([[r.leaseId, 'Ready to sign', 'Review and sign', true]]);
    await terminateLease(r.organizationId, r.leaseId, client);
    expect(await rows()).toEqual([[r.leaseId, 'Terminated', null, false]]);
    await expect(
      readSigningAgreement(await session(r.account.id), r.leaseId, client),
    ).rejects.toThrow('This lease is no longer open for signing.');
    await expect(sign(r.account, r.leaseId)).rejects.toThrow('no longer open for signing');
    expect(await r.email()).toEqual([]);
    expect(await r.mails()).toEqual([]);
  });

  check('leave a signed lease readable after it is over', async () => {
    const r = await running();
    await r.send();
    const ana = await client.user.findFirstOrThrow({ where: { email: r.ana.email } });
    for (const user of [r.owner, r.account, ana]) await sign(user, r.leaseId);
    await terminateLease(r.organizationId, r.leaseId, client);
    const [row] = await leaseAgreements(await session(r.account.id), client);
    expect(row.state).toEqual({ label: 'Terminated', tone: 'neutral', action: 'View' });
    expect(
      await readSigningAgreement(await session(r.account.id), r.leaseId, client),
    ).toMatchObject({ status: 'SIGNED' });
  });

  it('come with one login when two leases go out at once', async () => {
    client = database;
    const r = await running();
    const second = await createDraft(
      client,
      { ...r, unit: r.otherUnit },
      { tenantIds: [r.ana.id], primaryTenantId: r.ana.id },
    );
    // Checked at the same time, as two managers pressing “Send” would.
    const problems = await Promise.all(
      [r.leaseId, second.leaseId, r.leaseId, second.leaseId].map((leaseId) =>
        signingProblem(r.organizationId, leaseId, client, { invites: true }),
      ),
    );
    expect(problems).toEqual([null, null, null, null]);
    expect(await client.user.count({ where: { email: r.ana.email } })).toBe(1);
    await database.organization.delete({ where: { id: r.organizationId } });
  }, 20_000);
});
