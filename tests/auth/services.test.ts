import type { PrismaClient } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadRentProperties } from '@/lib/analysis/rent';
import { analysisService } from '@/lib/analysis/service';
import { invitedBy } from '@/lib/applications/invitations';
import { promoteApplication } from '@/lib/applications/promotion';
import { AREAS, type Area } from '@/lib/auth/areas';
import type { AuthSession } from '@/lib/auth/session';
import { changeRepair } from '@/lib/maintenance/change';
import { changeComment, deleteComment } from '@/lib/maintenance/comments';
import { recordRepair } from '@/lib/maintenance/record';
import { deleteRepair, loadRepairRemoval } from '@/lib/maintenance/remove';
import {
  addRequestComment,
  addRequestPhoto,
  createRequestAsManager,
} from '@/lib/maintenance/service';
import { actualReturnsService } from '@/lib/returns/actual-service';
import { helper } from '../support/team';

/**
 * Each page and action says whose it is. What they call looks again, so that a page which forgets to
 * ask tells nobody anything: for a helper with other work the database isn't even asked.
 */
const app = vi.hoisted(() => ({ asked: [] as string[], repair: null as object | null }));
const database = vi.hoisted(
  () =>
    new Proxy(
      {},
      {
        get: (_, table: string) => {
          // Whose a repair is, is known once it is found.
          if (table === 'maintenanceRequest' && app.repair)
            return { findFirst: async () => app.repair };
          app.asked.push(table);
          throw new Error('The database was asked');
        },
      },
    ),
);
vi.mock('@/lib/db/client', () => ({ db: database }));
const client = database as PrismaClient;

const session = (...areas: Area[]) =>
  ({ ...helper('org', ...areas), subjectId: 'robin', name: 'Robin' }) as AuthSession;
const repair = { title: 'Leak', priority: 'NORMAL' as const };
const asked = async (run: () => unknown) => {
  app.asked = [];
  // Some answer that it isn't allowed, and some don't answer.
  await Promise.resolve()
    .then(run)
    .catch(() => {});
  return app.asked.length > 0;
};

beforeEach(() => {
  app.repair = null;
});

describe('what a page calls', () => {
  it.each<[Area, string, (who: AuthSession) => unknown]>([
    [
      'REPAIRS',
      'adding a repair',
      (who) => createRequestAsManager(who, { ...repair, at: { unitId: 'u' } }),
    ],
    [
      'REPAIRS',
      'writing a repair down',
      (who) =>
        recordRepair(
          who,
          { unitId: 'u' },
          {
            title: 'Leak',
            stage: 'TODO',
            day: null,
            vendor: null,
            tenantId: null,
            costCents: null,
          },
          { client },
        ),
    ],
    [
      'REPAIRS',
      'saving its page',
      (who) =>
        changeRepair(who, 'r', {
          ...repair,
          description: '',
          status: 'NEW',
          updatedAt: '2026-12-24T15:00:00.000Z',
        }),
    ],
    ['REPAIRS', 'putting a comment right', (who) => changeComment(who, 'c', 'On my way')],
    ['REPAIRS', 'deleting a comment', (who) => deleteComment(who, 'c')],
    ['REPAIRS', 'asking what goes with a repair', (who) => loadRepairRemoval(who, 'r')],
    ['REPAIRS', 'deleting a repair', (who) => deleteRepair(who, 'r', [])],
    ['LEASING', 'taking an applicant in', (who) => promoteApplication(who, 'a', {}, client)],
    ['LEASING', 'estimating a rent', (who) => loadRentProperties(who, client)],
    [
      'MONEY',
      'the returns of a home',
      (who) =>
        actualReturnsService(who, client).load({
          propertyId: 'p',
          from: '2026-01-01',
          to: '2026-01-31',
        }),
    ],
    ['MONEY', 'an analysis', (who) => analysisService(who, client).selection()],
  ])('is for %s only: %s', async (area, _what, run) => {
    expect(await asked(() => run(session(area)))).toBe(true);
    expect(await asked(() => run(session(...AREAS.filter((one) => one !== area))))).toBe(false);
  });

  it('tells nobody else’s helper about a repair, nor takes a word or a picture for it', async () => {
    app.repair = { id: 'r', tenantId: 'alex', unitId: 'u', status: 'NEW' };
    const picture = new File(['x'], 'sink.jpg', { type: 'image/jpeg' });
    for (const run of [
      (who: AuthSession) => addRequestComment(who, 'r', 'On my way'),
      (who: AuthSession) => addRequestPhoto(who, 'r', picture),
    ]) {
      expect(await asked(() => run(session('REPAIRS')))).toBe(true);
      await expect(run(session('LEASING', 'MONEY'))).rejects.toThrow('Access denied');
      expect(await asked(() => run(session('LEASING', 'MONEY')))).toBe(false);
    }
  });

  it('sends invitations to apply in the name of whoever finds the tenants', () => {
    expect(invitedBy(session('LEASING'))).toEqual({ organizationId: 'org', createdBy: 'robin' });
    expect(() => invitedBy(session('REPAIRS', 'MONEY'))).toThrow('Manager access required.');
  });
});
