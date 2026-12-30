import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { connect } from '@/lib/db/connect';
import {
  archiveTemplate,
  chooseTemplates,
  createTemplate,
  defaultTemplate,
  deleteTemplate,
  ensureStandardTemplate,
  getTemplate,
  listTemplates,
  publishTemplate,
  readyTemplate,
  saveTemplateDraft,
  templateForEditing,
  templateVersion,
  templateVersions,
} from '@/lib/lease-create/template-service';
import { GENERIC_ITEMS } from '@/lib/lease-create/generic-lease';
import { STANDARD_V2_ITEMS } from '@/lib/lease-create/standard-v2';
import { newLeaseDraft } from '@/lib/lease-create/start';
import {
  contextFromDraft,
  createTermsSnapshot,
  STANDARD_FEES,
  type TemplateContent,
} from '@/lib/lease-create/templates';
import { emptyDraft } from '@/lib/lease-create/types';

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('lease template persistence', () => {
  const prisma = connect();
  const organizations: string[] = [];
  const by = 'Jordan Mills';

  /** An organization of its own per test, so none depends on another. */
  async function organization(state = 'TX') {
    const suffix = randomUUID();
    const organizationId = `template-org-${suffix}`;
    const propertyId = `template-property-${suffix}`;
    const unitId = `template-unit-${suffix}`;
    organizations.push(organizationId);
    await prisma.organization.create({ data: { id: organizationId, name: 'Template test' } });
    await prisma.property.create({
      data: {
        id: propertyId, organizationId, name: 'Test home', type: 'SINGLE_UNIT', street: '1 Test St',
        city: 'Austin', state, postalCode: '78701', yearBuilt: 1970,
      },
    });
    await prisma.unit.create({ data: { id: unitId, organizationId, propertyId, number: 'Home' } });
    return { organizationId, propertyId, unitId };
  }
  const edit = (content: TemplateContent, id: string, body: string): TemplateContent => ({
    ...content,
    items: content.items.map((item) => (item.id === id ? { ...item, body } : item)),
  });
  const openTemplate = async (organizationId: string, id: string) =>
    (await templateForEditing(organizationId, id, prisma))!;

  beforeAll(async () => {
    await prisma.$connect();
  });
  afterAll(async () => {
    const where = { organizationId: { in: organizations } };
    await prisma.lease.deleteMany({ where });
    await prisma.property.updateMany({ where, data: { defaultLeaseTemplateId: null } });
    await prisma.unit.deleteMany({ where });
    await prisma.property.deleteMany({ where });
    await prisma.leaseTemplate.deleteMany({ where });
    await prisma.organization.deleteMany({ where: { id: { in: organizations } } });
    await prisma.$disconnect();
  });

  const stockRow = (organizationId: string, version: number, items: typeof STANDARD_V2_ITEMS) =>
    prisma.leaseTemplate.create({
      data: {
        organizationId, name: 'Standard residential lease', version,
        defaultFees: { ...STANDARD_FEES, lateFee: '60' },
        items: {
          create: items.map((item) => ({
            section: item.section, title: item.title, body: item.body, sortOrder: item.order,
            required: item.required, includeWhen: item.includeWhen,
          })),
        },
      },
    });

  it('starts an organization on the general lease, once, for concurrent first visits', async () => {
    const { organizationId, propertyId } = await organization();
    const [a, b, c] = await Promise.all(
      [0, 1, 2].map(() => ensureStandardTemplate(organizationId, prisma)),
    );
    expect(new Set([a.id, b.id, c.id]).size).toBe(1);
    expect(a.version).toBe(1);
    expect(a.items.map((item) => item.title)).toEqual(GENERIC_ITEMS.map((item) => item.title));
    expect(a.values?.entry_notice).toBe('the notice the law requires');
    expect(await prisma.leaseTemplate.count({ where: { organizationId } })).toBe(1);
    const property = await prisma.property.findUniqueOrThrow({ where: { id: propertyId } });
    expect(property.defaultLeaseTemplateId).toBe(a.id);
    expect(await templateVersions(organizationId, a.id, prisma)).toMatchObject([{ version: 1 }]);
  });

  it('moves untouched earlier wording to the current lease and keeps the old version', async () => {
    const { organizationId, unitId } = await organization();
    const stock = await stockRow(organizationId, 2, STANDARD_V2_ITEMS);
    const prior = await prisma.lease.create({
      data: {
        organizationId, unitId, startDate: new Date('2026-01-01'), endDate: new Date('2026-12-31'),
        monthlyRent: 1000, deposit: 1000, status: 'ACTIVE', eSignStatus: 'SIGNED',
        signedAt: new Date('2026-01-01'), templateId: stock.id, templateVersion: 2,
        termsSnapshot: { template: { version: 2 }, items: [{ body: 'Original sent text.' }] },
      },
    });
    const standard = await ensureStandardTemplate(organizationId, prisma);
    expect(standard).toMatchObject({ id: stock.id, version: 3, defaultFees: { lateFee: '60' } });
    const wording = JSON.stringify(standard.items.filter((item) => item.title !== 'Lead-based paint'));
    expect(wording).not.toMatch(/less(or|ee)/i);
    expect((await templateVersions(organizationId, stock.id, prisma)).map((v) => v.version)).toEqual([3, 2]);
    const old = await templateVersion(organizationId, stock.id, 2, prisma);
    expect(old.items).toHaveLength(STANDARD_V2_ITEMS.length);
    expect(old.items[0].body).toContain('Lessor');
    const lease = await prisma.lease.findUniqueOrThrow({ where: { id: prior.id } });
    expect(lease.templateVersion).toBe(2);
    expect(JSON.stringify(lease.termsSnapshot)).toContain('Original sent text.');
    // Asking again changes nothing.
    expect((await ensureStandardTemplate(organizationId, prisma)).version).toBe(3);
  });

  it('moves wording of ours that nobody has published a change to, and only that', async () => {
    const { organizationId } = await organization();
    const { id } = await ensureStandardTemplate(organizationId, prisma);
    // As a release from before these clauses left it.
    const older = () =>
      prisma.leaseTemplateItem.deleteMany({
        where: { templateId: id, title: { in: ['Last month', 'Move-out month'] } },
      });
    await older();
    const standard = await ensureStandardTemplate(organizationId, prisma);
    expect(standard).toMatchObject({ id, version: 2 });
    expect(standard.items.map((item) => item.title)).toEqual(GENERIC_ITEMS.map((item) => item.title));
    expect(await templateVersions(organizationId, id, prisma)).toMatchObject([
      { version: 2, publishedBy: null },
      { version: 1, publishedBy: null },
    ]);
    const version = async () => (await ensureStandardTemplate(organizationId, prisma)).version;
    expect(await version()).toBe(2);

    // Somebody is changing it, and then has.
    await older();
    const opened = await openTemplate(organizationId, id);
    const content = edit(opened.content, opened.content.items[0].id, 'Our own wording.');
    await saveTemplateDraft(organizationId, id, { content, revision: opened.revision, by }, prisma);
    expect(await version()).toBe(2);
    await publishTemplate(organizationId, id, { revision: opened.revision + 1, by }, prisma);
    expect(await version()).toBe(3);
    expect((await getTemplate(organizationId, id, prisma))?.items[0].body).toBe('Our own wording.');
  });

  it('leaves wording a manager changed alone', async () => {
    const { organizationId } = await organization();
    const edited = STANDARD_V2_ITEMS.map((item, index) =>
      index === 3 ? { ...item, body: 'Our own wording.' } : item,
    );
    await stockRow(organizationId, 2, edited);
    const standard = await ensureStandardTemplate(organizationId, prisma);
    expect(standard.version).toBe(2);
    expect(standard.items[3].body).toBe('Our own wording.');
  });

  it('keeps edits in a draft until they are published, and keeps every version', async () => {
    const { organizationId, unitId } = await organization();
    const { id } = await ensureStandardTemplate(organizationId, prisma);
    const opened = await openTemplate(organizationId, id);
    const deposit = opened.content.items.find((item) => item.title === 'Security deposit')!;

    const saved = await saveTemplateDraft(
      organizationId, id,
      { content: edit(opened.content, deposit.id, 'New wording.'), revision: opened.revision, by },
      prisma,
    );
    expect(saved).toMatchObject({ revision: opened.revision + 1, hasDraft: true });
    const live = await getTemplate(organizationId, id, prisma);
    expect(live?.version).toBe(1);
    expect(live?.items.find((item) => item.id === deposit.id)?.body).toBe(deposit.body);

    const published = await publishTemplate(organizationId, id, { revision: opened.revision + 1, by }, prisma);
    if (!('template' in published)) throw new Error('not published');
    expect(published.template).toMatchObject({ version: 2, hasDraft: false });
    const next = await getTemplate(organizationId, id, prisma);
    // Clause ids survive, so a lease that changed this clause still points at it.
    expect(next?.items.find((item) => item.id === deposit.id)?.body).toBe('New wording.');
    const history = await templateVersions(organizationId, id, prisma);
    expect(history).toMatchObject([{ version: 2, publishedBy: by }, { version: 1 }]);
    const first = await templateVersion(organizationId, id, 1, prisma);
    expect(first.items.find((item) => item.id === deposit.id)?.body).toBe(deposit.body);

    // A lease keeps the wording it was made with.
    const draft = emptyDraft({ template: live!, propertyType: 'SINGLE_UNIT', yearBuilt: 1970, deposit: '1500' });
    const snapshot = createTermsSnapshot(live!, contextFromDraft(draft));
    const lease = await prisma.lease.create({
      data: {
        organizationId, unitId, startDate: new Date('2027-01-01'), endDate: new Date('2027-12-31'),
        monthlyRent: 1500, deposit: 1500, templateId: id, templateVersion: 1,
        termsSnapshot: snapshot as unknown as Prisma.InputJsonValue,
      },
    });
    expect(JSON.stringify(lease.termsSnapshot)).toContain('$1,500.00');
    expect(JSON.stringify(lease.termsSnapshot)).not.toContain('New wording.');
    await expect(deleteTemplate(organizationId, id, prisma)).rejects.toThrow('in use');
  });

  it('drops the draft when every edit is undone', async () => {
    const { organizationId } = await organization();
    const { id } = await ensureStandardTemplate(organizationId, prisma);
    const { content, revision } = await openTemplate(organizationId, id);
    const [item] = content.items;
    await saveTemplateDraft(organizationId, id, { content: edit(content, item.id, 'Changed.'), revision, by }, prisma);
    expect((await openTemplate(organizationId, id)).hasDraft).toBe(true);
    const undone = await saveTemplateDraft(organizationId, id, { content, revision: revision + 1, by }, prisma);
    expect(undone).toMatchObject({ hasDraft: false });
    expect((await openTemplate(organizationId, id)).hasDraft).toBe(false);
  });

  it('never overwrites someone else’s edits', async () => {
    const { organizationId } = await organization();
    const { id } = await ensureStandardTemplate(organizationId, prisma);
    const { content, revision } = await openTemplate(organizationId, id);
    const [item] = content.items;
    const attempts = await Promise.all(
      ['Mine.', 'Theirs.'].map((body) =>
        saveTemplateDraft(organizationId, id, { content: edit(content, item.id, body), revision, by: body }, prisma),
      ),
    );
    expect(attempts.filter((result) => 'conflict' in result)).toHaveLength(1);
    const kept = await openTemplate(organizationId, id);
    const loser = attempts.find((result) => 'conflict' in result)!;
    if (!('conflict' in loser)) throw new Error('expected a conflict');
    expect(loser.conflict.content.items[0].body).toBe(kept.content.items[0].body);
    expect(loser.conflict.savedBy).toBe(kept.content.items[0].body);
    // Publishing from the stale editor is refused as well.
    expect(await publishTemplate(organizationId, id, { revision, by }, prisma)).toHaveProperty('conflict');
    expect((await openTemplate(organizationId, id)).version).toBe(1);
  });

  it('reports what is missing instead of publishing an unfinished lease', async () => {
    const { organizationId } = await organization();
    const { id } = await createTemplate(organizationId, { kind: 'blank' }, by, prisma);
    const blank = await openTemplate(organizationId, id);
    expect(blank).toMatchObject({ version: 0, published: null, hasDraft: true });
    expect(await getTemplate(organizationId, id, prisma)).toBeNull();
    const refused = await publishTemplate(organizationId, id, { revision: blank.revision, by }, prisma);
    expect(refused).toMatchObject({ problems: [{ part: 'clauses' }] });

    // The refusal does not cost the editor its place.
    const content: TemplateContent = {
      ...blank.content,
      name: 'Short lease',
      items: [{ id: 'mine', section: 'CLAUSE', title: 'Rent', body: 'Rent is {{monthly_rent}}.', order: 0, required: false, includeWhen: 'ALWAYS' }],
    };
    const saved = await saveTemplateDraft(organizationId, id, { content, revision: blank.revision, by }, prisma);
    expect(saved).toHaveProperty('revision', blank.revision + 1);
    await publishTemplate(organizationId, id, { revision: blank.revision + 1, by }, prisma);
    const template = await getTemplate(organizationId, id, prisma);
    expect(template).toMatchObject({ version: 1, name: 'Short lease' });
    expect(template?.items[0].id).toBe(`${id}.mine`);
  });

  it('keeps another organization’s clauses and templates out of reach', async () => {
    const mine = await organization();
    const other = await organization();
    const { id } = await ensureStandardTemplate(mine.organizationId, prisma);
    const theirs = await ensureStandardTemplate(other.organizationId, prisma);
    const { content, revision } = await openTemplate(mine.organizationId, id);
    // A forged clause id gets one of our own instead of touching theirs.
    const forged = { ...content, items: [{ ...content.items[0], id: theirs.items[0].id, body: 'Forged.' }] };
    await saveTemplateDraft(mine.organizationId, id, { content: forged, revision, by }, prisma);
    await publishTemplate(mine.organizationId, id, { revision: revision + 1, by }, prisma);
    expect((await getTemplate(mine.organizationId, id, prisma))?.items[0].id).toMatch(new RegExp(`^${id}\\.`));
    expect((await getTemplate(other.organizationId, theirs.id, prisma))?.items[0].body).toBe(theirs.items[0].body);

    expect(await templateForEditing(mine.organizationId, theirs.id, prisma)).toBeNull();
    await expect(
      saveTemplateDraft(mine.organizationId, theirs.id, { content, revision: 0, by }, prisma),
    ).rejects.toThrow('not found');
    await expect(templateVersions(mine.organizationId, theirs.id, prisma)).rejects.toThrow('not found');
    await expect(templateVersion(mine.organizationId, theirs.id, 1, prisma)).rejects.toThrow('no longer');
    await expect(
      createTemplate(mine.organizationId, { kind: 'copy', templateId: theirs.id }, by, prisma),
    ).rejects.toThrow('not found');
    // Neither their property nor their template can be chosen, and then nothing at all is.
    for (const [propertyId, templateId, message] of [
      [other.propertyId, id, 'Property not found'],
      [mine.propertyId, theirs.id, 'Template not found'],
    ])
      await expect(
        chooseTemplates(mine.organizationId, { [propertyId]: templateId }, prisma),
      ).rejects.toThrow(message);
    await expect(
      chooseTemplates(mine.organizationId, { [mine.propertyId]: null, [other.propertyId]: null }, prisma),
    ).rejects.toThrow('Property not found');
    const chosen = async (where: { id: string }) =>
      (await prisma.property.findUniqueOrThrow({ where })).defaultLeaseTemplateId;
    expect(await chosen({ id: other.propertyId })).toBe(theirs.id);
    expect(await chosen({ id: mine.propertyId })).toBe(id);
  });

  it('creates state leases and copies, and picks the right one for a property', async () => {
    const { organizationId, propertyId } = await organization();
    const standard = await ensureStandardTemplate(organizationId, prisma);
    const texas = await createTemplate(organizationId, { kind: 'state', state: 'TX' }, by, prisma);
    const again = await createTemplate(organizationId, { kind: 'state', state: 'TX' }, by, prisma);
    const copy = await createTemplate(organizationId, { kind: 'copy', templateId: texas.id }, by, prisma);
    expect(await getTemplate(organizationId, texas.id, prisma)).toMatchObject({
      name: 'Texas lease', state: 'TX', version: 1, values: { deposit_return_period: '30 days' },
    });
    expect((await getTemplate(organizationId, again.id, prisma))?.name).toBe('Texas lease 2');
    expect((await getTemplate(organizationId, copy.id, prisma))?.name).toBe('Copy of Texas lease');
    await deleteTemplate(organizationId, again.id, prisma);
    await deleteTemplate(organizationId, copy.id, prisma);

    const choice = async () => {
      const { templates, properties, standardId } = await listTemplates(organizationId, prisma);
      expect(standardId).toBe(standard.id);
      return defaultTemplate(templates, properties[0], standardId)?.id;
    };
    expect(await choice()).toBe(standard.id);
    await chooseTemplates(organizationId, { [propertyId]: texas.id }, prisma);
    expect(await choice()).toBe(texas.id);
    // With no default of its own, a Texas property still gets the Texas lease.
    await chooseTemplates(organizationId, { [propertyId]: null }, prisma);
    expect(await choice()).toBe(texas.id);
    // Deleting the property's own template hands it back to the automatic choice.
    await chooseTemplates(organizationId, { [propertyId]: texas.id }, prisma);
    await deleteTemplate(organizationId, texas.id, prisma);
    expect((await prisma.property.findUniqueOrThrow({ where: { id: propertyId } })).defaultLeaseTemplateId).toBeNull();
    expect(await choice()).toBe(standard.id);
  });

  it('says which template each property starts from, and how many homes that is', async () => {
    const { organizationId, propertyId } = await organization();
    for (const number of ['2', '3'])
      await prisma.unit.create({ data: { organizationId, propertyId, number } });
    // Homes that are no longer rented out do not count.
    await prisma.unit.create({ data: { organizationId, propertyId, number: 'Old', status: 'ARCHIVED' } });
    const standard = await ensureStandardTemplate(organizationId, prisma);
    const texas = await createTemplate(organizationId, { kind: 'state', state: 'TX' }, by, prisma);
    const now = async () => {
      const { templates, properties } = await listTemplates(organizationId, prisma);
      const homes = (id: string) => templates.find((one) => one.id === id)!.homes;
      return { property: properties[0], homes: [homes(standard.id), homes(texas.id)] };
    };
    expect(await now()).toMatchObject({
      property: {
        homes: 3,
        template: { id: standard.id, name: 'Standard residential lease' },
        usual: texas.id,
        defaultLeaseTemplateId: standard.id,
      },
      homes: [3, 0],
    });
    await chooseTemplates(organizationId, { [propertyId]: null }, prisma);
    expect(await now()).toMatchObject({
      property: { template: { id: texas.id }, usual: texas.id, defaultLeaseTemplateId: null },
      homes: [0, 3],
    });
  });

  it('gives no property a template that was never published', async () => {
    const { organizationId, propertyId } = await organization();
    const { id } = await createTemplate(organizationId, { kind: 'blank' }, by, prisma);
    await expect(chooseTemplates(organizationId, { [propertyId]: id }, prisma)).rejects.toThrow(
      'Publish this template before using it for a property.',
    );
    const blank = (await listTemplates(organizationId, prisma)).templates.find((one) => one.id === id)!;
    expect(blank).toMatchObject({ name: 'Untitled lease', version: 0, hasDraft: true, homes: 0 });
    // The next one has a name of its own.
    const second = await createTemplate(organizationId, { kind: 'blank' }, by, prisma);
    expect((await openTemplate(organizationId, second.id)).content.name).toBe('Untitled lease 2');
  });

  it('writes a lease from a ready-made one without collecting copies', async () => {
    const { organizationId, unitId } = await organization();
    await ensureStandardTemplate(organizationId, prisma);
    const count = () => prisma.leaseTemplate.count({ where: { organizationId } });
    const ohio = await readyTemplate(organizationId, { kind: 'state', state: 'OH' }, by, prisma);
    expect(await count()).toBe(2);
    expect(await readyTemplate(organizationId, { kind: 'state', state: 'OH' }, by, prisma)).toEqual(ohio);
    expect(await count()).toBe(2);
    const draft = await newLeaseDraft(organizationId, { unitId, templateId: ohio.id }, prisma);
    expect(draft.template).toMatchObject({ id: ohio.id, name: 'Ohio lease' });

    // Once it says something else, the ready-made one is a template of its own again.
    const { content, revision } = await openTemplate(organizationId, ohio.id);
    await saveTemplateDraft(
      organizationId, ohio.id, { content: edit(content, content.items[0].id, 'Ours.'), revision, by }, prisma,
    );
    await publishTemplate(organizationId, ohio.id, { revision: revision + 1, by }, prisma);
    const next = await readyTemplate(organizationId, { kind: 'state', state: 'OH' }, by, prisma);
    expect(next.id).not.toBe(ohio.id);
    expect((await getTemplate(organizationId, next.id, prisma))?.name).toBe('Ohio lease 2');
    await expect(
      readyTemplate(organizationId, { kind: 'state', state: 'Atlantis' }, by, prisma),
    ).rejects.toThrow('Choose a state');
  });

  describe('a template that is put away', () => {
    /** The standard lease and the Texas one, which the property uses. */
    async function two() {
      const home = await organization();
      const { organizationId, propertyId } = home;
      const standard = await ensureStandardTemplate(organizationId, prisma);
      const texas = await createTemplate(
        organizationId,
        { kind: 'state', state: 'TX' },
        by,
        prisma,
      );
      await chooseTemplates(organizationId, { [propertyId]: texas.id }, prisma);
      const names = async () => {
        const { templates, archived } = await listTemplates(organizationId, prisma);
        return [templates, archived].map((all) => all.map(({ name }) => name).sort());
      };
      const property = async () =>
        (await listTemplates(organizationId, prisma)).properties.find(
          ({ id }) => id === propertyId,
        )!;
      const starts = async (templateId?: string) =>
        (await newLeaseDraft(organizationId, { unitId: home.unitId, templateId }, prisma)).template
          ?.id;
      return { ...home, standard: standard.id, texas: texas.id, names, property, starts };
    }

    it('starts no new lease, and has its properties back once it is restored', async () => {
      const { organizationId, propertyId, standard, texas, names, property, starts } = await two();
      expect(await starts()).toBe(texas);
      await archiveTemplate(organizationId, texas, true, prisma);
      expect(await names()).toEqual([['Standard residential lease'], ['Texas lease']]);
      expect(await getTemplate(organizationId, texas, prisma)).toBeNull();
      // Not for its property, not for somebody who has its address, and not for another property.
      expect(await starts()).toBe(standard);
      expect(await starts(texas)).toBe(standard);
      expect(await property()).toMatchObject({
        template: { id: standard },
        usual: standard,
        defaultLeaseTemplateId: null,
      });
      expect((await listTemplates(organizationId, prisma)).archived[0].homes).toBe(0);
      await expect(
        chooseTemplates(organizationId, { [propertyId]: texas }, prisma),
      ).rejects.toMatchObject({ message: 'Template not found.' });

      await archiveTemplate(organizationId, texas, false, prisma);
      expect(await names()).toEqual([['Standard residential lease', 'Texas lease'], []]);
      expect(await property()).toMatchObject({
        homes: 1,
        template: { id: texas },
        defaultLeaseTemplateId: texas,
      });
      expect(await starts()).toBe(texas);
    });

    it('gives the property another one for good when that is chosen meanwhile', async () => {
      const { organizationId, propertyId, standard, texas, property } = await two();
      await archiveTemplate(organizationId, texas, true, prisma);
      await chooseTemplates(organizationId, { [propertyId]: standard }, prisma);
      await archiveTemplate(organizationId, texas, false, prisma);
      expect(await property()).toMatchObject({
        template: { id: standard },
        usual: texas,
        defaultLeaseTemplateId: standard,
      });
    });

    it('stays with the leases that were written from it', async () => {
      const { organizationId, unitId, texas } = await two();
      const lease = await prisma.lease.create({
        data: {
          organizationId,
          unitId,
          startDate: new Date('2026-01-01'),
          endDate: new Date('2026-12-31'),
          monthlyRent: 1000,
          deposit: 1000,
          status: 'DRAFT',
          templateId: texas,
          templateVersion: 1,
        },
      });
      const before = await prisma.leaseTemplate.findUniqueOrThrow({ where: { id: texas } });
      await archiveTemplate(organizationId, texas, true, prisma);
      const after = await prisma.leaseTemplate.findUniqueOrThrow({ where: { id: texas } });
      // Its wording is as old as it was.
      expect(after).toEqual({ ...before, archivedAt: expect.any(Date) });
      expect(Math.abs(Number(after.archivedAt) - Date.now())).toBeLessThan(60_000);
      expect(await prisma.lease.findUniqueOrThrow({ where: { id: lease.id } })).toMatchObject({
        templateId: texas,
        templateVersion: 1,
      });
      expect((await listTemplates(organizationId, prisma)).archived[0].usageCount).toBe(1);
      await expect(deleteTemplate(organizationId, texas, prisma)).rejects.toThrow(
        'in use by a lease',
      );
      expect(await templateVersions(organizationId, texas, prisma)).toHaveLength(1);
      expect((await openTemplate(organizationId, texas)).content.name).toBe('Texas lease');

      // The ready-made one is made again, and a copy is a template like any other.
      const ready = await readyTemplate(organizationId, { kind: 'state', state: 'TX' }, by, prisma);
      expect(ready.id).not.toBe(texas);
      expect((await getTemplate(organizationId, ready.id, prisma))?.name).toBe('Texas lease 2');
      const copy = await createTemplate(
        organizationId,
        { kind: 'copy', templateId: texas },
        by,
        prisma,
      );
      expect(await getTemplate(organizationId, copy.id, prisma)).toMatchObject({
        name: 'Copy of Texas lease',
        version: 1,
      });
    });

    it('can be deleted while nothing uses it, and the last one put away comes first', async () => {
      const { organizationId, propertyId, standard, texas, names } = await two();
      await archiveTemplate(organizationId, texas, true, prisma);
      const blank = await createTemplate(organizationId, { kind: 'blank' }, by, prisma);
      await archiveTemplate(organizationId, blank.id, true, prisma);
      const { archived } = await listTemplates(organizationId, prisma);
      expect(archived.map(({ name, version }) => [name, version])).toEqual([
        ['Untitled lease', 0],
        ['Texas lease', 1],
      ]);
      await deleteTemplate(organizationId, texas, prisma);
      expect(await names()).toEqual([['Standard residential lease'], ['Untitled lease']]);
      const { defaultLeaseTemplateId } = await prisma.property.findUniqueOrThrow({
        where: { id: propertyId },
      });
      expect(defaultLeaseTemplateId).toBeNull();
      expect((await ensureStandardTemplate(organizationId, prisma)).id).toBe(standard);
    });

    it('leaves a lease to start from even when every one is put away', async () => {
      const { organizationId, standard, texas, starts } = await two();
      await archiveTemplate(organizationId, texas, true, prisma);
      await archiveTemplate(organizationId, standard, true, prisma);
      const { templates, archived, standardId } = await listTemplates(organizationId, prisma);
      expect(templates.map(({ id }) => id)).toEqual([standardId]);
      // Both can have been put away in the same millisecond.
      expect(archived.map(({ id }) => id).sort()).toEqual([standard, texas].sort());
      expect(await starts()).toBe(standardId);
    });

    it('is another landlord’s to put away and bring back only when it is theirs', async () => {
      const mine = await two();
      const other = await two();
      const missing = { message: 'Template not found.' };
      await expect(
        archiveTemplate(mine.organizationId, other.texas, true, prisma),
      ).rejects.toMatchObject(missing);
      expect((await other.names())[1]).toEqual([]);
      await archiveTemplate(other.organizationId, other.texas, true, prisma);
      await expect(
        archiveTemplate(mine.organizationId, other.texas, false, prisma),
      ).rejects.toMatchObject(missing);
      expect((await other.names())[1]).toEqual(['Texas lease']);
      expect((await mine.names())[1]).toEqual([]);
    });
  });

  it('starts leases on the template’s due day, with pets where it allows them', async () => {
    const { organizationId, unitId, propertyId } = await organization();
    await ensureStandardTemplate(organizationId, prisma);
    const { id } = await createTemplate(organizationId, { kind: 'general' }, by, prisma);
    const { content, revision } = await openTemplate(organizationId, id);
    const defaultFees = { ...content.defaultFees, rentDueDay: 5, petsAllowed: true as const, petDeposit: '300' };
    await saveTemplateDraft(organizationId, id, { content: { ...content, defaultFees }, revision, by }, prisma);
    await publishTemplate(organizationId, id, { revision: revision + 1, by }, prisma);
    expect((await getTemplate(organizationId, id, prisma))?.defaultFees).toMatchObject({
      rentDueDay: 5, petsAllowed: true,
    });

    const usual = await newLeaseDraft(organizationId, { unitId }, prisma);
    expect(usual).toMatchObject({ rentDueDay: 1, petDepositEnabled: false });
    expect(usual.options).not.toContain('pets-allowed');
    const asked = await newLeaseDraft(organizationId, { unitId, templateId: id }, prisma);
    expect(asked).toMatchObject({ rentDueDay: 5, petDeposit: '300', petDepositEnabled: true });
    expect(asked.options).toEqual(['auto-renew', 'pets-allowed']);
    await chooseTemplates(organizationId, { [propertyId]: id }, prisma);
    expect(await newLeaseDraft(organizationId, { unitId }, prisma)).toMatchObject({ rentDueDay: 5 });
    // One that is gone, or was never there, leaves the property's own.
    expect((await newLeaseDraft(organizationId, { unitId, templateId: 'nobody' }, prisma)).template?.id).toBe(id);
  });
});
