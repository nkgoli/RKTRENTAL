import type { PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';
import type { AuthSession } from '@/lib/auth/session';
import { connect } from '@/lib/db/connect';
import {
  getLeaseSignStatus,
  readSigningAgreement,
  sentCopyMatches,
  sendLeaseForSignature,
  SIGNATURE_CONSENT_VERSION,
  submitLeaseSignature,
} from '@/lib/esign/service';
import type { WizardDraft } from '@/lib/lease-create/types';
import { bringInLease } from '@/lib/leases/bring-in';
import { recordNotice } from '@/lib/leases/events';
import { loadPapers, notSigned, signedOnPaper, takeBack } from '@/lib/leases/paper';
import { canReopen } from '@/lib/leases/reopen';
import { activateLease, terminateLease } from '@/lib/leases/service';
import { updateLeaseTerms } from '@/lib/leases/terms';
import { createDraft, createHome, type Home } from './home';
import { createLandlord, d } from './landlord';
import { notesOn } from './notes';
import { rolledBack } from './rolled-back';

const now = new Date('2026-12-22T15:00:00.000Z');
const by = 'Jordan Mills';

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('leases and their papers', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  async function home(client: PrismaClient) {
    const h = await createHome(client);
    const options = { client, now };
    const read = (id: string) =>
      client.lease.findUniqueOrThrow({
        where: { id },
        include: { agreements: { orderBy: { version: 'asc' } }, charges: true, unit: true },
      });
    const session = async (one: Home['owner'], tenantId?: string): Promise<AuthSession> => {
      const { updatedAt, id, email, name, role } = await client.user.findUniqueOrThrow({
        where: { id: one.id },
      });
      const issuedAt = Math.floor(Date.now() / 1000);
      return {
        ...{ organizationId: h.organizationId, subjectId: id, email, name, role, tenantId },
        ...{ authVersion: updatedAt.getTime(), issuedAt, expiresAt: issuedAt + 3600 },
      };
    };
    const sign = async (id: string, who: AuthSession) => {
      const agreement = await readSigningAgreement(who, id, client);
      await submitLeaseSignature(
        who,
        id,
        {
          ...{ agreementId: agreement.id, snapshotHash: agreement.snapshotHash! },
          ...{ fullName: who.name, email: who.email, phone: '+1 (415) 555-0123' },
          ...{ consent: true, consentVersion: SIGNATURE_CONSENT_VERSION },
        },
        client,
      );
    };
    const written = async (change?: Partial<WizardDraft>) =>
      (await createDraft(client, h, change)).leaseId;
    const said = async (leaseId: string) =>
      (await notesOn(client, { leaseId, kind: 'NOTE' })).map(({ message }) => message);
    return { ...h, options, read, session, sign, written, said };
  }

  it('starts a draft that was printed and signed', () =>
    rolledBack(prisma, async (client) => {
      const h = await home(client);
      const id = await h.written();
      await signedOnPaper(h.organizationId, id, d('2026-12-20'), by, h.options);
      const lease = await h.read(id);
      expect(lease).toMatchObject({
        status: 'ACTIVE',
        eSignStatus: 'SIGNED_ELSEWHERE',
        signedAt: d('2026-12-20'),
        unit: { status: 'OCCUPIED' },
      });
      expect(lease.charges.map(({ kind }) => kind)).toEqual(['DEPOSIT']);
      const events = await client.leaseEvent.findMany({
        where: { leaseId: id },
        orderBy: { createdAt: 'asc' },
      });
      expect(events.map(({ message }) => message)).toEqual(
        expect.arrayContaining(['Lease started', 'Signed on paper Dec 20, 2026']),
      );
      // The same again says nothing new. Another day does.
      await signedOnPaper(h.organizationId, id, d('2026-12-20'), by, h.options);
      await signedOnPaper(h.organizationId, id, null, by, h.options);
      expect(await h.said(id)).toEqual(['Signed on paper Dec 20, 2026', 'Signed on paper']);
      expect((await h.read(id)).signedAt).toBeNull();
      await expect(
        sendLeaseForSignature(h.organizationId, id, client, { invites: true }),
      ).rejects.toThrow('signed outside the app');
    }));

  it('needs a draft to be finished', () =>
    rolledBack(prisma, async (client) => {
      const h = await home(client);
      const id = await h.written({ lessorAddress: '' });
      await expect(signedOnPaper(h.organizationId, id, null, by, h.options)).rejects.toThrow(
        'Finish this lease first.',
      );
      expect(await h.read(id)).toMatchObject({ status: 'DRAFT', eSignStatus: 'NOT_SENT' });
      expect(await h.said(id)).toEqual([]);
    }));

  it('stays as it was printed', () =>
    rolledBack(prisma, async (client) => {
      const h = await home(client);
      const id = await h.written();
      await signedOnPaper(h.organizationId, id, null, by, h.options);
      const before = await h.read(id);
      expect(await canReopen(h.organizationId, id, client, now)).toBe(false);
      const { startDate, endDate, deposit, lateFee, graceDays } = before;
      const terms = { startDate, endDate, graceDays, lateFee: String(lateFee) };
      const change = { ...terms, monthlyRent: '1600.00', deposit: String(deposit) };
      await updateLeaseTerms(h.organizationId, id, change, client, now);
      const after = await h.read(id);
      expect(Number(after.monthlyRent)).toBe(1600);
      expect(after.termsSnapshot).toEqual(before.termsSnapshot);
      expect(after.eSignStatus).toBe('SIGNED_ELSEWHERE');
      // The deposit is still owed: it was charged here, and nobody has paid it.
      await updateLeaseTerms(h.organizationId, id, { ...change, deposit: '0.00' }, client, now);
      expect((await h.read(id)).charges).toEqual([]);
      await updateLeaseTerms(h.organizationId, id, { ...change, deposit: '900' }, client, now);
      expect((await h.read(id)).charges.map(({ amount }) => Number(amount))).toEqual([900]);
      expect(await client.payment.count({ where: { leaseId: id } })).toBe(0);
    }));

  it('takes the place of the copy that is out, which nobody can sign then', () =>
    rolledBack(prisma, async (client) => {
      const h = await home(client);
      const id = await h.written();
      await activateLease(h.organizationId, id, client);
      await sendLeaseForSignature(h.organizationId, id, client, { invites: true });
      const tenant = await h.session(h.account, h.tenant.id);
      await h.sign(id, tenant);
      expect((await h.read(id)).eSignStatus).toBe('PARTIALLY_SIGNED');
      await signedOnPaper(h.organizationId, id, d('2026-12-21'), by, h.options);
      const { eSignStatus, agreements } = await h.read(id);
      expect([eSignStatus, agreements.length]).toEqual(['SIGNED_ELSEWHERE', 1]);
      expect(agreements[0].supersededAt).not.toBeNull();
      const owner = await h.session(h.owner);
      for (const who of [tenant, owner])
        await expect(readSigningAgreement(who, id, client)).rejects.toThrow(
          'This lease was signed on paper.',
        );
      expect((await getLeaseSignStatus(h.organizationId, id, client)).status).toBe(
        'SIGNED_ELSEWHERE',
      );
      // Nothing that happens to its terms makes it unsigned.
      await client.lease.update({ where: { id }, data: { occupants: 'Tom Tenant and a cat' } });
      expect((await h.read(id)).eSignStatus).toBe('SIGNED_ELSEWHERE');
    }));

  it('was not signed on paper after all, and can be sent', () =>
    rolledBack(prisma, async (client) => {
      const h = await home(client);
      const id = await h.written();
      await signedOnPaper(h.organizationId, id, d('2026-12-20'), by, h.options);
      await notSigned(h.organizationId, id, by, h.options);
      expect(await h.read(id)).toMatchObject({ eSignStatus: 'NOT_SENT', signedAt: null });
      expect(await canReopen(h.organizationId, id, client, now)).toBe(true);
      await expect(notSigned(h.organizationId, id, by, h.options)).rejects.toThrow(
        'This lease was not signed on paper.',
      );
      const { status } = await sendLeaseForSignature(h.organizationId, id, client, {
        invites: true,
      });
      expect(status).toBe('SENT');
      expect(await h.said(id)).toEqual(['Signed on paper Dec 20, 2026', 'Not signed on paper']);
    }));

  it('is taken back until everyone has signed', () =>
    rolledBack(prisma, async (client) => {
      const h = await home(client);
      const id = await h.written();
      await activateLease(h.organizationId, id, client);
      await expect(takeBack(h.organizationId, id, by, h.options)).rejects.toThrow(
        'This lease is not out for signature.',
      );
      await sendLeaseForSignature(h.organizationId, id, client, { invites: true });
      const tenant = await h.session(h.account, h.tenant.id);
      await h.sign(id, tenant);
      await takeBack(h.organizationId, id, by, h.options);
      expect(await h.read(id)).toMatchObject({ eSignStatus: 'NOT_SENT', signedAt: null });
      await expect(readSigningAgreement(tenant, id, client)).rejects.toThrow(
        'The agreement changed.',
      );
      expect(await h.said(id)).toEqual(['Taken back before everyone signed']);
      // Nothing in it is different for that.
      expect(await sentCopyMatches(h.organizationId, id, client)).toBe(true);
      const { startDate, endDate, deposit, lateFee, graceDays } = await h.read(id);
      const terms = { startDate, endDate, graceDays, lateFee: String(lateFee) };
      const change = { ...terms, monthlyRent: '1625.00', deposit: String(deposit) };
      await updateLeaseTerms(h.organizationId, id, change, client, now);
      expect(await sentCopyMatches(h.organizationId, id, client)).toBe(false);
      // It goes out once more, and what everyone has signed stays.
      await sendLeaseForSignature(h.organizationId, id, client, { invites: true });
      await h.sign(id, tenant);
      await h.sign(id, await h.session(h.owner));
      expect((await h.read(id)).eSignStatus).toBe('SIGNED');
      for (const one of [
        () => takeBack(h.organizationId, id, by, h.options),
        () => signedOnPaper(h.organizationId, id, null, by, h.options),
      ])
        await expect(one()).rejects.toThrow('Everyone has signed this lease.');
      expect((await h.read(id)).eSignStatus).toBe('SIGNED');
    }));

  it('are nobody else’s to change', () =>
    rolledBack(prisma, async (client) => {
      const h = await home(client);
      const theirs = await home(client);
      const id = await h.written();
      for (const change of [
        () => signedOnPaper(theirs.organizationId, id, null, by, h.options),
        () => notSigned(theirs.organizationId, id, by, h.options),
        () => takeBack(theirs.organizationId, id, by, h.options),
      ])
        await expect(change()).rejects.toThrow('Lease not found.');
      expect((await h.read(id)).status).toBe('DRAFT');
      expect(await loadPapers(theirs.organizationId, h.unit.id, h.options)).toEqual({
        ...{ current: null, next: null, draft: null, terms: null },
      });
    }));

  it('of a home are those of now, of what comes next and of what is being written', () =>
    rolledBack(prisma, async (client) => {
      const h = await createLandlord(client, now);
      const { organizationId } = h;
      const papers = (unitId: string) => loadPapers(organizationId, unitId, { client, now });
      const empty = await h.home();
      expect(await papers(empty)).toEqual({ current: null, next: null, draft: null, terms: null });

      const { id, unitId, tenantId } = await h.lease({ deposit: '1500.5', rentDueDay: 5 });
      await h.post();
      await h.pay(id, '1850.00', '2026-11-05');
      const file = (kind: 'LEASE' | 'OTHER', name: string) =>
        client.document.create({
          data: {
            ...{ organizationId, leaseId: id, kind, name, storageKey: `${id}-${name}` },
            ...{ sizeBytes: 10, mimeType: 'application/pdf' },
          },
        });
      await file('LEASE', 'Lease.pdf');
      await file('OTHER', 'Parking.pdf');
      const one = await papers(unitId);
      expect(one.current).toMatchObject({
        ...{ id, from: '2025-09-01', to: null, signed: true },
        tenants: [{ id: tenantId, name: 'Alex Rivera' }],
        files: [{ name: 'Lease.pdf' }],
      });
      expect(one).toMatchObject({ next: null, draft: null });
      // It has gone on since August, so the next one begins with the next rent.
      expect(one.terms).toEqual({
        tenants: [{ id: tenantId, name: 'Alex Rivera' }],
        ...{ startDate: '2027-01-05', rent: '1850', rentDueDay: 5, deposit: '1500.50' },
        ...{ lateFee: '75', graceDays: 5, settledUntil: expect.any(String) },
      });

      // Once they have said that they leave, the next one is for somebody else.
      const notice = { noticeGivenAt: d('2026-12-20'), moveOutDate: d('2027-01-31') };
      await recordNotice(organizationId, id, notice, by, client);
      expect((await papers(unitId)).terms).toMatchObject({
        tenants: [],
        startDate: '2027-02-01',
      });
      const kim = { name: 'Kim Cole', email: null, phone: null };
      const { leaseId: after } = await bringInLease(
        organizationId,
        unitId,
        {
          ...{ known: [], tenants: [kim], startDate: d('2027-02-01'), endDate: d('2028-01-31') },
          ...{ term: 'FIXED', monthlyRent: '1900.00', rentDueDay: 1, chargedFrom: null },
          ...{ deposit: '0.00', depositPaid: false, lateFee: '0.00', graceDays: 5 },
        },
        by,
        { client, now },
      );
      expect((await papers(unitId)).next).toMatchObject({
        ...{ id: after, tenants: [{ name: 'Kim Cole' }], from: '2027-02-01', to: '2028-01-31' },
        ...{ signed: true, files: [] },
      });
      // With them gone, only the next one is left.
      await terminateLease(organizationId, id, client, now);
      expect(await papers(unitId)).toMatchObject({
        current: null,
        next: { id: after },
        terms: null,
      });
      const { leaseId: draft } = await createDraft(client, await createHome(client));
      expect((await client.lease.findUniqueOrThrow({ where: { id: draft } })).status).toBe('DRAFT');
    }));

  it('say until when the rent is settled', () =>
    rolledBack(prisma, async (client) => {
      const h = await createLandlord(client, now);
      const terms = async (unitId: string) =>
        (await loadPapers(h.organizationId, unitId, { client, now })).terms;
      // Everything before January was paid without the app.
      const brought = await h.lease({
        ...{ startDate: d('2026-03-01'), endDate: d('2027-02-28'), term: 'FIXED' },
        ...{ chargedFrom: d('2027-01-01'), eSignStatus: 'SIGNED_ELSEWHERE' },
      });
      await h.post();
      expect(await h.rent(brought.id)).toEqual([]);
      expect(await terms(brought.unitId)).toMatchObject({
        startDate: '2027-03-01',
        settledUntil: '2026-12-31',
      });
      // December is open, and a part of it counts as well: it can't be asked for twice.
      const { id, unitId } = await h.lease({
        startDate: d('2026-11-01'),
        endDate: d('2027-10-31'),
      });
      await h.post();
      expect((await terms(unitId))!.settledUntil).toBeNull();
      await h.pay(id, '1850.00', '2026-11-02');
      await h.post();
      expect((await terms(unitId))!.settledUntil).toBe('2026-11-30');
      await h.pay(id, '100.00', '2026-12-02', 'PENDING');
      expect((await terms(unitId))!.settledUntil).toBe('2026-12-31');
    }));

  it('include a lease that is still being written', () =>
    rolledBack(prisma, async (client) => {
      const h = await home(client);
      const id = await h.written();
      const papers = await loadPapers(h.organizationId, h.unit.id, h.options);
      expect(papers).toMatchObject({
        ...{ current: null, next: null, terms: null },
        draft: {
          id,
          from: '2070-01-01',
          signed: false,
          files: [],
          tenants: [{ name: 'Tom Tenant' }],
        },
      });
    }));
});
