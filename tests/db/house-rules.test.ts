import type { PrismaClient } from '@prisma/client';
import { PDFDocument } from 'pdf-lib';
import { afterAll, describe, expect, it } from 'vitest';
import { connect } from '@/lib/db/connect';
import { deleteLeaseDraft } from '@/lib/lease-create/delete-draft';
import { removeBroughtIn } from '@/lib/leases/bring-in';
import { ruleNews, rulesOf } from '@/lib/rules/counts';
import { ruleNotice } from '@/lib/rules/notice';
import { mayRead } from '@/lib/rules/readers';
import { RuleError } from '@/lib/rules/store';
import type { NewFile } from '@/lib/storage/attached';
import { printedLines, printedText } from '../support/pdf';
import { d } from './landlord';
import { rolledBack } from './rolled-back';
import { ruleLandlord, type RuleLandlord } from './rule-landlord';
import { phonePhoto } from './stay-landlord';

const now = new Date('2026-12-28T17:00:00Z');
const DAY = 24 * 60;
const pdf = (name: string): NewFile => ({
  name,
  type: 'application/pdf',
  body: new TextEncoder().encode('%PDF-1.4\n%%EOF\n'),
});
/** What was wrong with it, field by field. */
const refused = async (saved: Promise<unknown>) => {
  const error = await saved.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(RuleError);
  const { problems, message } = error as RuleError;
  return Object.keys(problems).length ? problems : message;
};
const GONE = 'This rule is gone. Reload the page.';

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('house rules', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());
  const check = (title: string, run: (o: RuleLandlord, client: PrismaClient) => Promise<void>) =>
    it(title, () => rolledBack(prisma, async (c) => run(await ruleLandlord(c, now), c)));

  check('count everywhere, in a building or in one home', async (o, client) => {
    await o.add({ title: 'Quiet hours' });
    await o.add({ title: 'Trash 2', place: o.places.maple });
    await o.add({ title: 'Trash 10', place: o.places.maple });
    await o.add({ title: 'Dog', place: o.places.shared });
    await o.add({ title: 'Key', place: o.places.away });
    expect(await o.listed()).toEqual([
      'All homes: Quiet hours',
      'Maple Court: Trash 2, Trash 10',
      'Maple Court 102: Dog',
      'Oak Row 1: Key',
    ]);
    const { groups, places, removed, email } = await o.page();
    expect(groups.map(({ people }) => people)).toEqual([
      '',
      '',
      'Dana Das and Kim Lee',
      'Sam Castillo',
    ]);
    expect(places).toEqual([
      {
        id: o.propertyId,
        name: 'Maple Court',
        homes: [
          { leaseId: o.own.id, name: 'Maple Court 101', people: 'Alex Rivera' },
          { leaseId: o.shared.id, name: 'Maple Court 102', people: 'Dana Das and Kim Lee' },
        ],
      },
      {
        id: o.oakId,
        name: 'Oak Row',
        homes: [{ leaseId: o.away.id, name: 'Oak Row 1', people: 'Sam Castillo' }],
      },
    ]);
    expect([removed, email]).toEqual([[], true]);

    const read = async (leaseId: string) =>
      (await rulesOf(client, o.organizationId, leaseId, now)).map(({ title }) => title);
    expect(await read(o.own.id)).toEqual(['Quiet hours', 'Trash 2', 'Trash 10']);
    expect(await read(o.shared.id)).toEqual(['Dog', 'Quiet hours', 'Trash 2', 'Trash 10']);
    expect(await read(o.away.id)).toEqual(['Key', 'Quiet hours']);
    expect((await o.ofLease(o.shared.id))!.rules.map(({ place }) => place)).toEqual([
      ...[o.places.shared, 'all', o.places.maple, o.places.maple],
    ]);
    expect((await o.ofLease(o.shared.id))!.places).toEqual([
      { id: o.propertyId, name: 'Maple Court', homes: [places[0].homes[1]] },
    ]);
    // Whoever looks at a lease later sees when each of them came.
    expect(await o.activity(o.shared.id)).toEqual(
      ['Quiet hours', 'Trash 2', 'Trash 10', 'Dog'].map(
        (title) => `House rule added: ${title}, from January 27, 2027`,
      ),
    );
  });

  check('leave what was signed as it is', async (o, client) => {
    const { shared, dana } = o;
    await o.signs(dana, shared.id, -60);
    const terms = () =>
      client.lease.findUniqueOrThrow({
        where: { id: shared.id },
        include: { agreements: { include: { parties: true } }, documents: true, tenants: true },
      });
    const before = await terms();
    const { id } = await o.add({ files: [pdf('Rules.pdf')] });
    await o.save(id, { text: 'Other words.' }, 5);
    await o.remove(id, 10);
    expect(await terms()).toEqual(before);
  });

  check('are one rule, however often the form is sent', async (o, client) => {
    const key = 'one-key-for-one-form';
    const first = await o.add({ key, files: [pdf('Rules.pdf')] });
    const again = await o.add({ key, files: [pdf('Rules.pdf')] }, 1);
    expect(again).toEqual(first);
    expect(await client.houseRule.count({ where: { organizationId: o.organizationId } })).toBe(1);
    expect(o.storage.files.size).toBe(1);
    expect(await o.activity(o.own.id)).toHaveLength(1);
    expect(await refused(o.add({ key: 'short' }))).toBe(GONE);
  });

  check('change, and say so once', async (o, client) => {
    const { id } = await o.add({ place: o.places.maple });
    const row = () => client.houseRule.findUniqueOrThrow({ where: { id } });
    await o.save(id, { place: o.places.maple }, 5);
    expect(await row()).toMatchObject({ version: 1, changedAt: now, told: 1 });
    await o.save(id, { place: o.places.maple, text: 'No loud music after 11 PM.' }, 10);
    expect(await row()).toMatchObject({ version: 2, changedAt: o.after(10), told: 2 });
    // Later, for everybody. Those who have it already have read what it says.
    await o.save(id, { text: 'No loud music after 11 PM.' }, 20);
    expect(await o.listed()).toEqual(['All homes: Quiet hours']);
    expect(await o.activity(o.own.id)).toEqual([
      'House rule added: Quiet hours, from January 27, 2027',
      'House rule changed: Quiet hours',
    ]);
    expect(await o.activity(o.away.id)).toEqual([
      'House rule added: Quiet hours, from January 27, 2027',
    ]);
    await o.save(id, { place: o.places.oak, text: 'No loud music after 11 PM.' }, 30);
    expect((await o.activity(o.own.id)).at(-1)).toBe('House rule removed: Quiet hours');
    expect(await o.activity(o.away.id)).toHaveLength(1);
  });

  check('go on with the lease that renews the one they were made for', async (o, client) => {
    const { shared, dana, kim, alex } = o;
    const { id } = await o.add({ place: o.places.shared });
    await client.lease.update({ where: { id: shared.id }, data: { term: 'FIXED' } });
    const next = await o.lives([dana, kim], '2027-09-01', { unitId: shared.unitId });
    const titles = async (leaseId: string, at = now) =>
      (await rulesOf(client, o.organizationId, leaseId, at)).map(({ title }) => title);
    expect(await titles(next.id)).toEqual(['Quiet hours']);
    // Once for the two leases of one stay.
    const { groups, places } = await o.page();
    expect(groups).toMatchObject([
      { name: 'Maple Court 102', place: o.places.shared, rules: [{ id }] },
    ]);
    expect(places[0].homes.map(({ leaseId }) => leaseId)).toEqual([o.own.id, shared.id]);
    // The other way round, too.
    const dog = await o.add({ title: 'Dog', place: `lease:${next.id}` });
    expect(await titles(shared.id)).toEqual(['Dog', 'Quiet hours']);
    for (const lease of [shared, next])
      expect(await o.activity(lease.id)).toContain('House rule added: Dog, from January 27, 2027');
    await o.remove(dog.id);
    const later = (Date.parse('2027-09-02T12:00:00Z') - now.getTime()) / 60_000;
    expect((await o.page(later)).groups).toMatchObject([
      { name: 'Maple Court 102', place: `lease:${next.id}`, rules: [{ id }] },
    ]);
    // What is chosen for the one lease and named by the other is no change.
    await o.save(id, { place: `lease:${next.id}` }, 5);
    expect(await client.houseRule.findUnique({ where: { id } })).toMatchObject({
      version: 1,
      leaseId: shared.id,
    });

    // Whoever moves in after them has a lease of their own.
    await client.lease.updateMany({
      where: { id: { in: [shared.id, next.id] } },
      data: { status: 'ENDED', moveOutDate: d('2026-12-20') },
    });
    const other = await o.lives([alex], '2026-12-21', { unitId: shared.unitId });
    expect(await titles(other.id)).toEqual([]);
    expect(await titles(shared.id)).toEqual([]);
    expect(await o.listed()).toEqual([]);
    expect(await o.ofLease(shared.id)).toBeNull();
    // It can't be made for somebody who has left.
    expect(await refused(o.add({ place: o.places.shared }))).toEqual({
      place: 'Choose where it applies.',
    });
  });

  check('bring files, and lose those that are taken off', async (o, client) => {
    const { id } = await o.add({
      text: '',
      files: [
        pdf('House rules.pdf'),
        { name: 'IMG 1.jpeg', type: 'image/jpeg', body: await phonePhoto() },
      ],
    });
    const files = async () => (await o.page()).groups[0].rules[0].files;
    const [paper, photo] = await files();
    expect([paper, photo]).toEqual([
      { id: paper.id, name: 'House rules.pdf', mimeType: 'application/pdf', sizeBytes: 15 },
      { ...photo, name: 'IMG 1.jpg', mimeType: 'image/jpeg' },
    ]);
    const stored = () => [...o.storage.files.keys()].sort();
    expect(stored()).toHaveLength(2);
    await o.save(id, { text: '', keep: [photo.id], files: [pdf('New.pdf')] }, 5);
    expect((await files()).map(({ name }) => name)).toEqual(['IMG 1.jpg', 'New.pdf']);
    expect(stored()).toHaveLength(2);
    expect(stored().join()).not.toContain('House_rules');
    expect(await client.document.count({ where: { houseRuleId: id } })).toBe(2);
    await o.save(id, { text: '', keep: (await files()).map((file) => file.id) }, 6);
    expect(await client.houseRule.findUnique({ where: { id } })).toMatchObject({ version: 2 });

    // It has to say something.
    expect(await refused(o.save(id, { text: '' }, 7))).toEqual({
      text: 'Write the rule or add a file.',
    });
    const many = Array.from({ length: 4 }, (_, index) => pdf(`${index}.pdf`));
    const keep = (await files()).map((file) => file.id);
    expect(await refused(o.save(id, { keep, files: many }, 7))).toEqual({
      files: 'A rule can have up to 5 files.',
    });
    expect(await refused(o.add({ files: [{ ...pdf('a.pdf'), name: 'a.exe' }] }))).toEqual({
      files: 'Choose a PDF, a Word file or a photo.',
    });
    expect(await refused(o.add({ files: [{ ...pdf('a.jpg'), type: 'image/jpeg' }] }))).toEqual({
      files: '“a.jpg” isn’t a PDF, a Word file or a photo.',
    });
    // Nothing of it stays behind.
    expect(stored()).toHaveLength(2);
  });

  check('are kept when they are removed, and can come back', async (o, client) => {
    const { id } = await o.add({ place: o.places.shared, files: [pdf('Rules.pdf')] });
    await o.remove(id, 5);
    expect(await o.listed()).toEqual([]);
    expect(await rulesOf(client, o.organizationId, o.shared.id, now)).toEqual([]);
    expect((await o.page()).removed).toEqual([
      {
        id,
        title: 'Quiet hours',
        name: 'Maple Court 102',
        removedAt: o.after(5).toISOString(),
      },
    ]);
    expect(await refused(o.save(id, { text: 'Later' }, 6))).toBe(GONE);
    expect(await refused(o.tell(id, 6))).toBe(GONE);
    expect(await o.remove(id, 7)).toEqual({ told: false });
    expect(await o.putBack(id, 8)).toEqual({ told: false });
    expect(await o.putBack(id, 9)).toEqual({ told: false });
    expect(await o.listed()).toEqual(['Maple Court 102: Quiet hours']);
    expect(await o.activity(o.shared.id)).toEqual([
      'House rule added: Quiet hours, from January 27, 2027',
      'House rule removed: Quiet hours',
      'House rule added again: Quiet hours',
    ]);
    expect((await o.page()).groups[0].rules[0].files).toHaveLength(1);
  });

  check('of one landlord are nothing to another', async (o, client) => {
    const { id } = await o.add();
    const other = await ruleLandlord(client, now);
    expect(await other.listed()).toEqual([]);
    expect(await refused(other.save(id, { text: 'Mine now.' }))).toBe(GONE);
    expect(await refused(other.remove(id))).toBe(GONE);
    expect(await refused(other.putBack(id))).toBe(GONE);
    expect(await refused(other.tell(id))).toBe(GONE);
    for (const place of Object.values(o.places))
      expect(await refused(other.add({ place }))).toEqual({ place: 'Choose where it applies.' });
    const mine = await other.add();
    expect(await refused(other.save(mine.id, { place: o.places.oak }))).toEqual({
      place: 'Choose where it applies.',
    });
    expect(await rulesOf(client, other.organizationId, o.own.id, now)).toEqual([]);
    expect(await other.ofLease(o.own.id)).toBeNull();
    expect(await o.page()).toMatchObject({ groups: [{ rules: [{ text: expect.any(String) }] }] });
  });

  check('are read by those they are for', async (o, client) => {
    const { organizationId, alex, dana, sam, lives } = o;
    const [everywhere, maple, dog] = [
      await o.add(),
      await o.add({ place: o.places.maple }),
      await o.add({ place: o.places.shared }),
    ].map(({ id }) => id);
    const reads = async (who: { tenantId?: string; ownerId?: string }) =>
      [
        await mayRead(client, { organizationId, ...who }, everywhere, now),
        await mayRead(client, { organizationId, ...who }, maple, now),
        await mayRead(client, { organizationId, ...who }, dog, now),
      ].map((may) => (may ? 'yes' : 'no'));
    expect(await reads({})).toEqual(['yes', 'yes', 'yes']);
    expect(await reads({ tenantId: alex.id })).toEqual(['yes', 'yes', 'no']);
    expect(await reads({ tenantId: dana.id })).toEqual(['yes', 'yes', 'yes']);
    expect(await reads({ tenantId: sam.id })).toEqual(['yes', 'no', 'no']);
    expect(await reads({ tenantId: 'nobody' })).toEqual(['no', 'no', 'no']);

    // Before somebody signs, they read what they are going to live by.
    const lee = await o.resident('Lee Fox');
    const next = await lives([lee], '2027-02-01', { status: 'DRAFT', eSignStatus: 'NOT_SENT' });
    expect(await reads({ tenantId: lee.id })).toEqual(['no', 'no', 'no']);
    await o.signs(lee, next.id, 1);
    expect(await reads({ tenantId: lee.id })).toEqual(['yes', 'yes', 'no']);
    expect(
      (await rulesOf(client, organizationId, next.id, now)).map(({ title }) => title),
    ).toHaveLength(2);

    // An owner reads those of what they own.
    const olive = await o.user('Olive Owner', 'MANAGER', { role: 'OWNER' });
    await client.property.update({ where: { id: o.oakId }, data: { ownerId: olive.id } });
    expect(await reads({ ownerId: olive.id })).toEqual(['yes', 'no', 'no']);
    await client.property.update({ where: { id: o.propertyId }, data: { ownerId: olive.id } });
    expect(await reads({ ownerId: olive.id })).toEqual(['yes', 'yes', 'yes']);
    expect(await reads({ ownerId: 'nobody' })).toEqual(['no', 'no', 'no']);

    await o.remove(maple, 5);
    expect(await reads({})).toEqual(['yes', 'yes', 'yes']);
    expect(await reads({ tenantId: alex.id })).toEqual(['yes', 'no', 'no']);
    expect(await reads({ ownerId: olive.id })).toEqual(['yes', 'no', 'yes']);
    await client.lease.update({ where: { id: o.own.id }, data: { status: 'ENDED' } });
    expect(await reads({ tenantId: alex.id })).toEqual(['no', 'no', 'no']);
  });

  check('are news until they count, and for two weeks', async (o, client) => {
    const { organizationId, own, alex } = o;
    const news = async (minutes: number, who = alex.id, leaseId = own.id) =>
      (await ruleNews(client, organizationId, leaseId, who, o.after(minutes))).map(
        ({ title, startsOn, changed }) => `${title} ${startsOn}${changed ? ' changed' : ''}`,
      );
    const { id } = await o.add();
    await o.add({ title: 'Trash', from: '2026-12-28' });
    expect(await news(1)).toEqual(['Quiet hours 2027-01-27', 'Trash 2026-12-28']);
    expect(await news(15 * DAY)).toEqual(['Quiet hours 2027-01-27']);
    expect(await news(31 * DAY)).toEqual([]);
    // Put right at once, it is still a new one.
    await o.save(id, { text: 'No loud music.' }, 60);
    expect(await news(61)).toContain('Quiet hours 2027-01-27');
    await o.save(id, { text: 'No music.' }, 40 * DAY);
    expect(await news(41 * DAY)).toEqual(['Quiet hours 2027-01-27 changed']);

    expect(await news(1, 'nobody')).toEqual([]);
    expect(await news(1, alex.id, o.shared.id)).toEqual([]);
    // They have read it before they signed.
    await o.signs(alex, own.id, 45 * DAY);
    expect(await news(46 * DAY)).toEqual([]);
  });

  check('can be printed as a notice', async (o, client) => {
    const { organizationId, storage } = o;
    const file = await PDFDocument.create();
    file.addPage([300, 300]);
    const { id } = await o.add({
      place: o.places.shared,
      title: 'One dog',
      text: 'You may keep Bella.\n\nShe stays on a leash in the hallway.',
      files: [
        { name: 'Map.pdf', type: 'application/pdf', body: await file.save() },
        { name: 'Yard.jpg', type: 'image/jpeg', body: await phonePhoto() },
        pdf('Broken.pdf'),
      ],
    });
    const notice = await ruleNotice(organizationId, id, { client, now, storage });
    expect(notice!.name).toBe('House rule One dog.pdf');
    const read = await PDFDocument.load(notice!.body);
    expect(read.getTitle()).toBe('One dog');
    expect(printedText(read)).toBe(
      [
        'Harbor Homes December 28, 2026 House rule One dog',
        'Applies to Maple Court 102 From January 27, 2027 Tenants Dana Das and Kim Lee',
        'You may keep Bella. She stays on a leash in the hallway.',
        'Files Map.pdf, attached Broken.pdf, can’t be shown Yard.jpg',
      ].join(' '),
    );
    const { width } = read.getPages().at(-1)!.getSize();
    expect([read.getPageCount(), width]).toEqual([2, 300]);
    expect(printedLines(read).some(({ text }) => /sign/i.test(text))).toBe(false);

    const everywhere = await o.add();
    const plain = await ruleNotice(organizationId, everywhere.id, { client, now, storage });
    expect(printedText(await PDFDocument.load(plain!.body))).toBe(
      'Harbor Homes December 28, 2026 House rule Quiet hours Applies to All homes From January 27, 2027 No loud music after 10 PM.',
    );
    expect(await ruleNotice('somebody', id, { client, now, storage })).toBeNull();
    // Printed at ten in the evening, it has the date it is there.
    const evening = { client, now: new Date('2026-12-30T04:00:00Z'), storage };
    const dated = async (zone?: string) => {
      const file = await ruleNotice(organizationId, everywhere.id, { ...evening, zone });
      return printedText(await PDFDocument.load(file!.body));
    };
    expect(await dated('America/Chicago')).toMatch(/^Harbor Homes December 29, 2026 House rule/);
    expect(await dated()).toMatch(/^Harbor Homes December 30, 2026 House rule/);
  });

  check('go with a draft that is deleted', async (o, client) => {
    const { organizationId, storage } = o;
    const lee = await o.resident('Lee Fox');
    const draft = await o.lives([lee], '2027-02-01');
    await o.add({ place: `lease:${draft.id}`, files: [pdf('Rules.pdf')] });
    await client.lease.update({
      where: { id: draft.id },
      data: { status: 'DRAFT', eSignStatus: 'NOT_SENT', signedAt: null },
    });
    expect(storage.files.size).toBe(1);
    const gone = await deleteLeaseDraft(organizationId, draft.id, client, (key) =>
      storage.delete(key),
    );
    expect(gone).toMatchObject({ ok: true });
    expect(storage.files.size).toBe(0);
    expect(await client.houseRule.count({ where: { organizationId } })).toBe(0);
  });

  check('stay with their other lease when one is removed', async (o, client) => {
    const { organizationId, storage, shared, dana, kim } = o;
    await client.lease.update({ where: { id: shared.id }, data: { term: 'FIXED' } });
    const renewal = await o.lives([dana, kim], '2027-09-01', {
      ...{ unitId: shared.unitId, eSignStatus: 'SIGNED_ELSEWHERE' },
    });
    const { id } = await o.add({ place: `lease:${renewal.id}`, files: [pdf('Rules.pdf')] });
    await removeBroughtIn(organizationId, renewal.id, {
      ...{ client, now, removeBytes: (key: string) => storage.delete(key) },
    });
    expect(await o.listed()).toEqual(['Maple Court 102: Quiet hours']);
    expect(await client.houseRule.findUnique({ where: { id } })).toMatchObject({
      leaseId: shared.id,
    });
    expect(storage.files.size).toBe(1);
  });
});
