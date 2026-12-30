import type { PrismaClient } from '@prisma/client';
import { PDFDocument } from 'pdf-lib';
import { afterAll, describe, expect, it } from 'vitest';
import type { CompanyDetails } from '@/lib/company/input';
import { letterheadOf } from '@/lib/company/letterhead';
import { loadCompany } from '@/lib/company/load';
import { logoFile, saveCompany } from '@/lib/company/store';
import { conditionFile } from '@/lib/condition/pdf';
import { connect } from '@/lib/db/connect';
import { previewLetter } from '@/lib/deposits/send';
import { changeDraft } from '@/lib/deposits/store';
import { newLeaseDraft, renewalDraft } from '@/lib/lease-create/start';
import { activateLease } from '@/lib/leases/service';
import { listingDraft } from '@/lib/listings/store';
import { sendMail } from '@/lib/mail/send';
import { ruleNotice } from '@/lib/rules/notice';
import { moveOutTenant } from '@/lib/tenants/service';
import { printedText } from '../support/pdf';
import { drafts, leave, now, read, year } from './deposit-landlord';
import { createDraft, createHome, type Home } from './home';
import { d } from './landlord';
import { listingLandlord, memory } from './listing-landlord';
import { rolledBack } from './rolled-back';
import { ruleLandlord } from './rule-landlord';
import { stayLandlord } from './stay-landlord';
import { inside, whileOpen } from './while-open';

const harbor: CompanyDetails = {
  name: 'Harbor Homes LLC',
  address: '9 Cedar Row\nAustin, TX 78702',
  phone: '(512) 555-0188',
  email: 'office@harbor.example',
};
const logo = (of: number) => ({ body: new Uint8Array([of]), width: 600, height: 100 });

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('the company (PostgreSQL)', () => {
  const [prisma, other] = [connect(), connect()];
  afterAll(() => Promise.all([prisma.$disconnect(), other.$disconnect()]));
  const check = (title: string, run: (client: PrismaClient) => Promise<void>) =>
    it(title, () => rolledBack(prisma, run));

  describe('what it says about itself', () => {
    const start = async (client: PrismaClient, name = 'Jordan Mills') => {
      const { id: organizationId } = await client.organization.create({ data: { name } });
      const { id: subjectId } = await client.user.create({
        data: {
          ...{ organizationId, name: 'Jordan Mills', role: 'MANAGER' },
          email: `jordan-${organizationId}@example.test`,
        },
      });
      const storage = memory();
      const save = (details: Partial<CompanyDetails>, file?: ReturnType<typeof logo> | null) =>
        saveCompany({ organizationId, subjectId }, { ...harbor, ...details }, file, {
          ...{ client, storage },
        });
      return { organizationId, storage, save, load: () => loadCompany(organizationId, client) };
    };

    check('is kept, and goes again where nothing is typed', async (client) => {
      const { save, load } = await start(client);
      const other = await start(client, 'Bay Homes');
      const nothing = { address: null, phone: null, email: null, logo: null };
      expect(await load()).toEqual({ name: 'Jordan Mills', ...nothing });
      expect(await save({})).toEqual({ ...harbor, logo: null });
      expect(await load()).toEqual({ ...harbor, logo: null });
      // Whoever leaves the name out does business in their own.
      const none = { name: '', address: null, phone: null, email: null };
      expect(await save(none)).toEqual({ name: 'Jordan Mills', ...nothing });
      expect(await other.load()).toEqual({ name: 'Bay Homes', ...nothing });
    });

    check('has one logo, which stays until there is another or none', async (client) => {
      const { organizationId, storage, save, load } = await start(client);
      const first = (await save({}, logo(1))).logo!;
      expect(first).toMatchObject({ width: 600, height: 100 });
      const [, id] = /^\/logo\/([a-z0-9]+)\.png\?v=[a-z0-9]+$/.exec(first.href)!;
      const shown = () => logoFile(id, { client, storage });
      expect(await shown()).toEqual(new Uint8Array([1]));
      expect(storage.keys()).toEqual([
        expect.stringMatching(new RegExp(`^org/${organizationId}/logo/[^/]+\\.png$`)),
      ]);

      await save({ phone: null });
      expect(await load()).toEqual({ ...harbor, phone: null, logo: first });
      expect(storage.keys()).toHaveLength(1);

      // An email that has the address of the first one shows the next one.
      const second = (await save({}, { ...logo(2), width: 90 })).logo!;
      expect(second.width).toBe(90);
      expect(second.href).not.toBe(first.href);
      expect(second.href.split('?')[0]).toBe(first.href.split('?')[0]);
      expect(await shown()).toEqual(new Uint8Array([2]));
      expect(storage.keys()).toHaveLength(1);

      expect((await save({}, null)).logo).toBeNull();
      expect(storage.keys()).toEqual([]);
      expect(await shown()).toBeNull();
      expect(await logoFile('unknown', { client, storage })).toBeNull();
      // There is none to take away any more.
      expect((await save({}, null)).logo).toBeNull();
    });

    check('leaves no file behind when it can’t be saved', async (client) => {
      const { organizationId, storage, save, load } = await start(client);
      await save({}, logo(1));
      const [kept] = storage.keys();
      const gone = { organizationId, subjectId: 'gone' };
      await expect(
        saveCompany(gone, { ...harbor, name: '' }, logo(2), { client, storage }),
      ).rejects.toThrow();
      expect(storage.keys()).toEqual([kept]);
      expect((await load()).logo).not.toBeNull();
      await save({}, logo(3));
      expect(storage.keys()).toHaveLength(1);
      expect(storage.keys()).not.toContain(kept);
    });

    it('has one logo when two are saved at once', async () => {
      const { id: organizationId } = await prisma.organization.create({
        data: { name: 'Harbor Homes' },
      });
      try {
        const { id: subjectId } = await prisma.user.create({
          data: {
            ...{ organizationId, name: 'Jordan Mills', role: 'MANAGER' },
            email: `jordan-${organizationId}@example.test`,
          },
        });
        const storage = memory();
        const save = (client: PrismaClient, of: number) =>
          saveCompany({ organizationId, subjectId }, harbor, logo(of), { client, storage });
        const second = await whileOpen(
          prisma,
          (tx) => save(inside(tx), 1),
          () => save(other, 2),
        );
        expect(await loadCompany(organizationId, prisma)).toEqual(second);
        expect([...storage.files.values()]).toEqual([new Uint8Array([2])]);
      } finally {
        await prisma.user.deleteMany({ where: { organizationId } });
        await prisma.organization.delete({ where: { id: organizationId } });
      }
    }, 30_000);

    check('goes with the company', async (client) => {
      const { organizationId, save } = await start(client);
      await save({}, logo(1));
      await client.user.deleteMany({ where: { organizationId } });
      await client.organization.delete({ where: { id: organizationId } });
      expect(await client.companyLogo.count({ where: { organizationId } })).toBe(0);
    });
  });

  describe('a lease that names it as the landlord', () => {
    const moved = { address: '9 Cedar Row\nAustin, TX 78702', phone: '(512) 555-0188' };
    const today = { lessorAddress: '9 Cedar Row, Austin, TX 78702', lessorPhone: moved.phone };
    const say = (client: PrismaClient, { organizationId: id }: Home, email?: string) =>
      client.organization.update({ where: { id }, data: { ...moved, email } });
    const draft = async (client: PrismaClient, h: Home) => {
      const { lessorName, lessorAddress, lessorPhone, lessorEmail } = await newLeaseDraft(
        h.organizationId,
        { unitId: h.unit.id },
        client,
      );
      return { lessorName, lessorAddress, lessorPhone, lessorEmail };
    };

    check('begins with where it is and how to reach it', async (client) => {
      const h = await createHome(client);
      await client.property.update({ where: { id: h.property.id }, data: { ownerId: null } });
      const nothing = { lessorAddress: '', lessorPhone: '', lessorEmail: '' };
      expect(await draft(client, h)).toEqual({ lessorName: 'Harbor Homes LLC', ...nothing });
      await say(client, h, 'office@harbor.example');
      expect(await draft(client, h)).toEqual({
        ...{ lessorName: 'Harbor Homes LLC', ...today, lessorEmail: 'office@harbor.example' },
      });
    });

    check('has the owner’s own words where that is somebody else', async (client) => {
      const h = await createHome(client);
      await say(client, h);
      const olive = { lessorName: 'Olive Owner', lessorEmail: h.owner.email };
      expect(await draft(client, h)).toEqual({ ...olive, lessorAddress: '', lessorPhone: '' });
      // Whoever runs the company and owns the home is found where the company is.
      await client.user.update({ where: { id: h.owner.id }, data: { role: 'MANAGER' } });
      expect(await draft(client, h)).toEqual({ ...olive, ...today });
    });

    check('says where it is now, not where it was in the lease before', async (client) => {
      const h = await createHome(client);
      const earlier = { lessorPhone: '555 0100', lessorEmail: 'jordan@harbor.example' };
      const { leaseId } = await createDraft(client, h, {
        ...{ lessorName: 'Harbor Homes LLC', ...earlier },
      });
      await activateLease(h.organizationId, leaseId, client);
      const renewed = async () => {
        const { lessorName, lessorAddress, lessorPhone, lessorEmail } = (await renewalDraft(
          h.organizationId,
          leaseId,
          client,
        ))!;
        return { lessorName, lessorAddress, lessorPhone, lessorEmail };
      };
      const before = {
        ...{ lessorName: 'Harbor Homes LLC', lessorAddress: '100 Main Street', ...earlier },
      };
      expect(await draft(client, h)).toEqual(before);
      expect(await renewed()).toEqual(before);
      // Whoever signs keeps the email they sign with.
      await say(client, h, 'office@harbor.example');
      const after = { ...before, ...today };
      expect(await draft(client, h)).toEqual(after);
      expect(await renewed()).toEqual(after);
      // It is called something else now. The lease was with the other one.
      await client.organization.update({
        where: { id: h.organizationId },
        data: { name: 'Bay Homes' },
      });
      expect(await draft(client, h)).toEqual(before);
      expect(await renewed()).toEqual(before);
    });
  });

  describe('its phone', () => {
    check('is the number of a new listing, and not of one that has none', async (client) => {
      const o = await listingLandlord(client, new Date('2026-12-28T18:00:00Z'));
      const { organizationId, unitId } = o;
      const phone = async () => (await listingDraft(organizationId, unitId, client))!.phone;
      expect(await phone()).toBe('');
      await client.organization.update({
        where: { id: organizationId },
        data: { phone: harbor.phone },
      });
      expect(await phone()).toBe(harbor.phone);
      await o.list({ phone: '' });
      expect(await phone()).toBe('');
      await o.list({ phone: '(512) 555-0100' });
      expect(await phone()).toBe('(512) 555-0100');
    });
  });

  describe('its letters', () => {
    const say = async (
      client: PrismaClient,
      { organizationId, storage }: { organizationId: string; storage: ReturnType<typeof memory> },
      details: Partial<CompanyDetails> = {},
    ) => {
      const { id: subjectId } = await client.user.findFirstOrThrow({
        where: { organizationId, role: 'MANAGER' },
      });
      const said = { ...harbor, name: 'Harbor Homes', ...details };
      await saveCompany({ organizationId, subjectId }, said, undefined, { client, storage });
    };
    const HEAD = 'Harbor Homes 9 Cedar Row Austin, TX 78702 (512) 555-0188 office@harbor.example';
    const words = async (file: { body: Uint8Array } | null) =>
      printedText(await PDFDocument.load(file!.body));

    check('have its logo, and go out without it when the file is lost', async (client) => {
      const h = await stayLandlord(client, now);
      const { organizationId, storage } = h;
      const options = { client, storage };
      expect(await letterheadOf(organizationId, options)).toBeNull();
      const session = { organizationId, subjectId: h.jordan.id };
      await saveCompany(session, harbor, logo(7), options);
      expect(await letterheadOf(organizationId, options)).toEqual({ ...harbor, logo: logo(7) });
      storage.files.clear();
      expect(await letterheadOf(organizationId, options)).toEqual({ ...harbor, logo: null });
    });

    check('about a deposit say where to answer', async (client) => {
      const h = await stayLandlord(client, now);
      const lease = await year(h, client);
      await leave(h, client, lease.id);
      const options = { client, now, storage: h.storage };
      const { seen, statement } = await read(client, h, lease.id);
      expect(statement).toMatchObject({ landlord: 'Harbor Homes', replyTo: null });
      const letter = async () => words(await previewLetter(h.jordan, lease.id, options));
      expect((await letter()).startsWith('Harbor Homes January 4, 2027 Alex Rivera')).toBe(true);

      // A draft that was there before keeps what it says. The paper is the new one.
      await say(client, h);
      const after = await read(client, h, lease.id);
      expect(after.statement.replyTo).toBeNull();
      expect(after.seen).not.toBe(seen);
      expect((await letter()).startsWith(`${HEAD} January 4, 2027 Alex Rivera`)).toBe(true);
      await changeDraft(h.jordan, lease.id, { replyTo: 'PO Box 9' }, options);
      expect(await letter()).toContain('Harbor Homes January 4, 2027 PO Box 9 Alex Rivera');

      // The next one has it from the start, not the address of the letter before.
      const casey = await h.resident('Casey Wu');
      const next = await h.lives([casey], '2026-01-01', { deposit: '900', term: 'FIXED' });
      expect((await read(client, h, next.id)).statement.replyTo).toBe(harbor.address);
      await moveOutTenant(h.organizationId, casey.id, next.id, client, now, d('2026-12-31'));
      expect((await drafts(client, h)).at(-1)).toMatchObject({ replyTo: harbor.address });
    });

    check('about a deposit are answered where that landlord is', async (client) => {
      const h = await stayLandlord(client, now);
      await say(client, h);
      const from = async (landlord_name: string, landlord_address: string) => {
        const lease = await h.lives([await h.resident('Casey Wu')], '2026-01-01', {
          deposit: '900',
          termsSnapshot: { context: { values: { landlord_name, landlord_address } } },
        });
        const { landlord, replyTo } = (await read(client, h, lease.id)).statement;
        return [landlord, replyTo];
      };
      // The company has moved since that lease was signed.
      const company = ['Harbor Homes', harbor.address];
      expect(await from('Harbor Homes', '1 Old Row, Austin, TX 78701')).toEqual(company);
      // It only looks after the home. The deposit is the owner’s.
      const olive = ['Olive Owner', '7 Pine St, Austin, TX 78703'];
      expect(await from(olive[0], olive[1])).toEqual(olive);
      // Nobody has ever said where they are.
      expect(await from(olive[0], '')).toEqual([olive[0], harbor.address]);
    });

    check('stand on a condition report and on a house rule', async (client) => {
      const h = await stayLandlord(client, now);
      const lease = await h.lives([h.alex], '2026-12-15');
      const report = await h.start(h.jordan, lease.id);
      const options = { client, now, storage: h.storage };
      const file = async () => words(await conditionFile(h.jordan, report, options));
      expect((await file()).startsWith('Move-in condition')).toBe(true);
      await say(client, h);
      expect((await file()).startsWith(`${HEAD} Move-in condition`)).toBe(true);

      const o = await ruleLandlord(client, now);
      const { id } = await o.add();
      await say(client, o);
      const notice = await words(await ruleNotice(o.organizationId, id, options));
      expect(notice.startsWith(`${HEAD} January 4, 2027 House rule Quiet hours`)).toBe(true);
    });
  });

  describe('its emails', () => {
    check('are signed with how to reach it', async (client) => {
      const { id: organizationId } = await client.organization.create({ data: harbor });
      const { body, html } = await sendMail(
        {
          ...{ organizationId, eventKey: 'test', kind: 'TEST', recipient: 'alex@example.test' },
          content: {
            ...{ subject: 'A test', heading: 'A test', text: ['It works.'], from: harbor.name },
          },
        },
        { client, transport: { name: 'mock', send: async () => ({ status: 'ACCEPTED' }) } },
      );
      expect(body).toMatch(
        /\n\nHarbor Homes LLC\n9 Cedar Row, Austin, TX 78702\n\(512\) 555-0188 · office@harbor\.example$/,
      );
      expect(html).toContain('office@harbor.example');
    });
  });
});
