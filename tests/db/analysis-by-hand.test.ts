import { afterAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { analysisService } from '@/lib/analysis/service';
import { connect } from '@/lib/db/connect';
import { payload } from '../analysis/fixture';
import { createLandlord } from './landlord';
import { rolledBack } from './rolled-back';

const now = new Date('2026-12-20T15:00:00Z');

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('a saved analysis, by hand', () => {
  const database = connect();
  afterAll(() => database.$disconnect());

  async function home(client: PrismaClient) {
    const { organizationId } = await createLandlord(client, now);
    const { id: propertyId } = await client.property.findFirstOrThrow({
      where: { organizationId },
    });
    const as = (over = {}) =>
      analysisService({ organizationId, role: 'MANAGER', areas: [], ...over }, client);
    const save = async (expectedRevision = 0, over = {}) => {
      const saved = await as().save({
        ...{ propertyId, expectedRevision, status: 'READY', payload: payload(propertyId) },
        ...over,
      });
      if (!saved.ok) throw new Error(JSON.stringify(saved));
      return saved.data;
    };
    const remove = (expectedRevision: number, createdAt?: string) =>
      as().remove({ propertyId, expectedRevision, createdAt });
    const rows = () => client.roiAnalysisState.count({ where: { organizationId } });
    return { organizationId, propertyId, as, save, remove, rows };
  }

  it('is deleted, and the property keeps its own details', () =>
    rolledBack(database, async (client) => {
      const h = await home(client);
      const where = { id: h.propertyId };
      const before = await client.property.findUniqueOrThrow({ where });
      const draft = await h.as().loadDraft(h.propertyId, now);
      const { revision, createdAt } = await h.save();
      expect(await h.remove(revision, createdAt)).toEqual({ ok: true, data: null });
      expect(await h.as().loadSaved(h.propertyId)).toEqual({ ok: true, data: null });
      expect(await client.property.findUniqueOrThrow({ where })).toEqual(before);
      // What the next one starts from is what the first one started from.
      expect(await h.as().loadDraft(h.propertyId, now)).toEqual(draft);
      // Gone is gone, whoever did it.
      expect(await h.remove(revision, createdAt)).toEqual({ ok: true, data: null });
      expect(await h.save()).toMatchObject({ revision: 1, status: 'READY' });
    }));

  it('stays when somebody changed it meanwhile', () =>
    rolledBack(database, async (client) => {
      const h = await home(client);
      const { revision, createdAt } = await h.save();
      await h.save(revision, { status: 'DRAFT' });
      expect(await h.remove(revision, createdAt)).toEqual({
        ok: false,
        code: 'CONFLICT',
        currentRevision: 2,
      });
      expect(await h.rows()).toBe(1);
      expect(await h.remove(2)).toEqual({ ok: true, data: null });
      expect(await h.rows()).toBe(0);
    }));

  it('that was saved anew isn’t taken for the one before it', () =>
    rolledBack(database, async (client) => {
      const h = await home(client);
      const first = await h.save();
      await h.remove(first.revision);
      const second = await h.save();
      // Both are their first version.
      expect([first.revision, second.revision]).toEqual([1, 1]);
      await client.roiAnalysisState.updateMany({
        where: { organizationId: h.organizationId },
        data: { createdAt: new Date(Date.parse(first.createdAt) + 5_000) },
      });
      const conflict = { ok: false, code: 'CONFLICT', currentRevision: 1 };
      const over = { payload: payload(h.propertyId), status: 'DRAFT', propertyId: h.propertyId };
      const old = { expectedRevision: 1, createdAt: first.createdAt };
      expect(await h.as().save({ ...over, ...old })).toEqual(conflict);
      expect(await h.remove(1, first.createdAt)).toEqual(conflict);
      const current = await h.as().loadSaved(h.propertyId);
      if (!current.ok || !current.data) throw new Error('It is there.');
      expect(current.data).toMatchObject({ revision: 1, status: 'READY' });
      const { createdAt } = current.data;
      expect(await h.as().save({ ...over, expectedRevision: 1, createdAt })).toMatchObject({
        ok: true,
        data: { revision: 2, status: 'DRAFT' },
      });
    }));

  it('says that it is gone to whoever still has it open', () =>
    rolledBack(database, async (client) => {
      const h = await home(client);
      const { revision } = await h.save();
      await h.remove(revision);
      expect(
        await h.as().save({
          ...{ propertyId: h.propertyId, expectedRevision: revision, status: 'DRAFT' },
          payload: payload(h.propertyId),
        }),
      ).toEqual({ ok: false, code: 'CONFLICT', currentRevision: 0 });
      expect(await h.rows()).toBe(0);
    }));

  it('can be deleted when nobody can read it any more', () =>
    rolledBack(database, async (client) => {
      const h = await home(client);
      const { revision } = await h.save();
      const where = { organizationId: h.organizationId };
      await client.roiAnalysisState.updateMany({ where, data: { payload: { old: true } } });
      expect(await h.as().loadSaved(h.propertyId)).toEqual({
        ok: false,
        code: 'INVALID',
        currentRevision: revision,
      });
      expect(await h.remove(revision)).toEqual({ ok: true, data: null });
      expect(await h.as().loadSaved(h.propertyId)).toEqual({ ok: true, data: null });
    }));

  it('is deleted by its own people only, and only when they work with money', () =>
    rolledBack(database, async (client) => {
      const h = await home(client);
      const other = await home(client);
      await h.save();
      const { propertyId } = h;
      const request = { propertyId, expectedRevision: 1 };
      expect(await other.as().remove(request)).toEqual({ ok: false, code: 'NOT_FOUND' });
      for (const over of [
        { role: 'HELPER', areas: ['REPAIRS', 'LEASING'] },
        { role: 'OWNER' },
        { role: 'TENANT' },
        { organizationId: ' ' },
      ])
        expect(await h.as(over).remove(request)).toEqual({ ok: false, code: 'FORBIDDEN' });
      for (const wrong of [
        null,
        { ...request, expectedRevision: -1 },
        { ...request, createdAt: 'yesterday' },
        { ...request, organizationId: h.organizationId },
      ])
        expect(await h.as().remove(wrong)).toMatchObject({ ok: false, code: 'INVALID' });
      expect(await h.as().remove({ ...request, propertyId: 'nowhere' })).toEqual({
        ok: false,
        code: 'NOT_FOUND',
      });
      expect(await h.rows()).toBe(1);
      expect(await h.as({ role: 'HELPER', areas: ['MONEY'] }).remove(request)).toEqual({
        ok: true,
        data: null,
      });
    }));
});
