import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { connect } from '../../src/lib/db/connect';
import { choosePassword, device } from '../auth/by-email';
import { PASSWORD } from '../homes/office';
import { fits, seen, signInTo } from '../lease-create/editor';
import { days, inputDate, shortDate } from '../support/sample-lease';
import { rented } from './rented';

/** Who is on a lease changes while it runs: somebody moves in with the others, or out before them. */

const db = connect();
test.afterAll(() => db.$disconnect());
test.describe.configure({ timeout: 120_000 });

const button = (within: Page | Locator, name: string) =>
  within.getByRole('button', { name, exact: true });
const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const row = (page: Page, name: string) =>
  card(page, 'Tenants').getByRole('listitem').filter({ hasText: name });
const more = (page: Page, name: string) =>
  card(page, 'Tenants').getByLabel(`More about ${name}`, { exact: true });
const tab = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Lease sections' }).getByRole('link', { name }).click();
/** What is to be done about one of them. */
async function picks(page: Page, name: string, what: string) {
  await more(page, name).click();
  await button(card(page, 'Tenants'), what).click();
}
const onLease = async (leaseId: string) => {
  const rows = await db.leaseTenant.findMany({
    where: { leaseId },
    include: { tenant: { select: { name: true } } },
    orderBy: { tenant: { name: 'asc' } },
  });
  return rows.map(({ tenant, isPrimary }) => `${tenant.name}${isPrimary ? ' (primary)' : ''}`);
};

for (const [kind, width] of [
  ['desktop', 1280],
  ['phone', 390],
] as const)
  test.describe(`on a ${kind}`, () => {
    const viewport = { width, height: 844 };
    test.use({ viewport });
    const looksRight = async (page: Page) => {
      await fits(page);
      await seen(page);
    };
    /** Saves what a dialog holds, which says so and gives the focus back. */
    const saves = async (page: Page, verb: string, says: string, back: Locator) => {
      const dialog = page.getByRole('dialog');
      await button(dialog, verb).click();
      await expect(page.getByText(says, { exact: true })).toBeVisible();
      await expect(dialog).toHaveCount(0);
      await expect(back).toBeFocused();
    };

    test('somebody moves in with the others, and out before them', async ({ page, browser }) => {
      const { id, organizationId, email } = await rented(db);
      const dialog = page.getByRole('dialog');
      await signInTo(page, `/leases/${id}`, email, PASSWORD);
      const add = button(card(page, 'Tenants'), 'Add tenant');
      await expect(row(page, 'Alex Rivera')).toBeVisible();
      await expect(more(page, 'Alex Rivera')).toHaveCount(0);
      await add.click();
      await expect(dialog.getByRole('textbox', { name: 'Name' })).toBeFocused();
      await dialog.getByRole('textbox', { name: 'Name' }).fill('Casey Rivera');
      const address = `casey-${randomUUID()}@example.test`;
      await dialog.getByLabel('Email', { exact: true }).fill(address);
      await dialog.getByLabel('Email them a login').check();
      await dialog.getByLabel('Move-in date').fill(inputDate(days.ago(9)));
      await looksRight(page);
      await saves(page, 'Add', 'Casey Rivera added', add);
      await expect(row(page, 'Casey Rivera')).toContainText(`Since ${shortDate(days.ago(9))}`);
      await looksRight(page);

      // They get an email, and find the lease with everybody on it.
      const { body } = await db.emailDelivery.findFirstOrThrow({
        where: { organizationId, recipient: address },
      });
      const portal = await device(browser, viewport);
      await choosePassword(portal, body.match(/https?:\S+\/welcome\/\S+/)![0], 'Casey', PASSWORD);
      await portal.goto('/lease');
      await expect(card(portal, 'Maple Court 2A')).toContainText('$1,850 a month');
      await expect(card(portal, 'Maple Court 2A')).toContainText('Alex Rivera');
      await looksRight(portal);

      await picks(page, 'Casey Rivera', 'Make primary');
      await expect(page.getByText('Primary tenant: Casey Rivera')).toBeVisible();
      await expect(row(page, 'Casey Rivera')).toContainText('Primary');
      expect(await onLease(id)).toEqual(['Alex Rivera', 'Casey Rivera (primary)']);

      await picks(page, 'Casey Rivera', 'Record move-out');
      await dialog.getByLabel('Moved out', { exact: true }).fill(inputDate(days.ago(2)));
      await looksRight(page);
      await saves(page, 'Save', 'Move-out recorded', more(page, 'Casey Rivera'));
      await expect(row(page, 'Casey Rivera')).toContainText(`Moved out ${shortDate(days.ago(2))}`);
      expect(await onLease(id)).toEqual(['Alex Rivera (primary)']);
      await looksRight(page);
      await portal.reload();
      await expect(portal.getByText('$1,850 a month')).toHaveCount(0);
      await looksRight(portal);

      // It was another day, and then it wasn't true at all.
      await picks(page, 'Casey Rivera', 'Edit dates');
      await dialog.getByLabel('Move-out date').fill(inputDate(days.ago(3)));
      await looksRight(page);
      await saves(page, 'Save', 'Dates saved', more(page, 'Casey Rivera'));
      await expect(row(page, 'Casey Rivera')).toContainText(`Moved out ${shortDate(days.ago(3))}`);
      await picks(page, 'Casey Rivera', 'Undo move-out');
      await looksRight(page);
      await saves(page, 'Undo move-out', 'Move-out undone', more(page, 'Casey Rivera'));
      await expect(row(page, 'Casey Rivera')).toContainText(`Since ${shortDate(days.ago(9))}`);
      await portal.reload();
      await expect(card(portal, 'Maple Court 2A')).toContainText('$1,850 a month');

      await picks(page, 'Casey Rivera', 'Remove');
      await expect(page.getByRole('dialog', { name: 'Remove Casey Rivera?' })).toBeVisible();
      await looksRight(page);
      await saves(page, 'Remove', 'Casey Rivera removed', add);
      await expect(row(page, 'Casey Rivera')).toHaveCount(0);
      await expect(more(page, 'Alex Rivera')).toHaveCount(0);
      await portal.reload();
      await expect(portal.getByText('Maple Court 2A')).toHaveCount(0);
      await looksRight(portal);
      await portal.context().close();
      await tab(page, 'Activity');
      for (const note of [
        `Casey Rivera added from ${shortDate(days.ago(9))}`,
        'Primary tenant: Casey Rivera',
        `Casey Rivera moved out ${shortDate(days.ago(2))}`,
        `Casey Rivera moved out ${shortDate(days.ago(2))} → ${shortDate(days.ago(3))}`,
        'Move-out of Casey Rivera undone',
        'Casey Rivera removed',
      ])
        await expect(
          page.getByRole('listitem').filter({ has: page.getByText(note, { exact: true }) }),
        ).toContainText('Morgan Manager');
    });

    test('what everybody signed stands, and the next lease goes along', async ({
      page,
      browser,
    }) => {
      const { id, unitId, tenantId, email, lease, ending, read, joins, signs, signsIn } =
        await rented(db);
      await signs();
      const kim = await joins(ending.tenantId);
      const { endDate } = await read();
      const next = await lease({
        ...{ unitId, tenantId, term: 'FIXED' },
        ...{ startDate: days.before(endDate, -1), endDate: days.before(endDate, -365) },
      });
      const dialog = page.getByRole('dialog');
      const signatures = dialog.getByRole('radiogroup', { name: 'Signatures' });
      await signInTo(page, `/leases/${id}`, email, PASSWORD);
      const add = button(card(page, 'Tenants'), 'Add tenant');

      // Somebody who rents here already.
      await add.click();
      await dialog.getByRole('textbox', { name: 'Name' }).fill('le');
      await button(dialog, 'Kim Lee').click();
      await expect(button(dialog, 'Remove Kim Lee')).toBeFocused();
      await expect(dialog.getByLabel('Add to next lease')).toBeChecked();
      await button(dialog, 'Add').click();
      await expect(signatures.getByText('Choose one.')).toBeVisible();
      await expect(signatures).toBeFocused();
      await looksRight(page);
      expect(await onLease(id)).toEqual(['Alex Rivera (primary)']);
      await signatures.getByText('Agreed in writing').click();
      await saves(page, 'Add', 'Kim Lee added', add);
      for (const one of [id, next.id])
        expect(await onLease(one)).toEqual(['Alex Rivera (primary)', 'Kim Lee']);
      expect((await read()).eSignStatus).toBe('SIGNED');
      await tab(page, 'Agreement');
      await expect(card(page, 'Terms')).toContainText('When signed: Alex Rivera');
      await looksRight(page);

      // They read what was signed before they came, and have nothing to sign.
      const later = await signsIn(browser, viewport, kim);
      await later.goto(`/lease?lease=${id}`);
      await expect(card(later, 'Maple Court 2A')).toContainText('$1,850 a month');
      await looksRight(later);
      await later.getByRole('link', { name: 'View signed lease' }).click();
      await expect(later.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(later.getByRole('button', { name: /sign/i })).toHaveCount(0);
      await looksRight(later);
      await later.context().close();

      // Whoever signed it leaves, and the one who stays signs anew.
      await tab(page, 'Overview');
      await picks(page, 'Alex Rivera', 'Record move-out');
      await dialog.getByLabel('Moved out', { exact: true }).fill(inputDate(days.ago(1)));
      await dialog.getByLabel('Remove from next lease').uncheck();
      await signatures.getByText('Sign again').click();
      await looksRight(page);
      await saves(page, 'Save', 'Move-out recorded', more(page, 'Alex Rivera'));
      expect(await onLease(id)).toEqual(['Kim Lee (primary)']);
      expect(await onLease(next.id)).toEqual(['Alex Rivera (primary)', 'Kim Lee']);
      expect((await read()).eSignStatus).toBe('NOT_SENT');
      const former = await signsIn(browser, viewport);
      await expect(card(former, 'Maple Court 2A').first()).toBeVisible();
      await looksRight(former);
      await former.goto(`/sign/leases/${id}`);
      await expect(former.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(former.getByRole('button', { name: /sign/i })).toHaveCount(0);
      await looksRight(former);
      await former.context().close();
    });

    test('their own page asks who moved out', async ({ page }) => {
      const { id, organizationId, email, tenant, read } = await rented(db);
      const casey = await tenant('Casey Rivera');
      await db.leaseTenant.create({ data: { organizationId, leaseId: id, tenantId: casey } });
      await signInTo(page, `/tenants/${casey}`, email, PASSWORD);
      const dialog = page.getByRole('dialog');
      const who = dialog.getByRole('radiogroup', { name: 'Who moved out' });
      const moves = page.locator('#move-dates');
      await button(moves, 'Record move-out').click();
      await expect(who.getByLabel('Only Casey')).toBeChecked();
      await dialog.getByLabel('Moved out', { exact: true }).fill(inputDate(days.ago(2)));
      await looksRight(page);
      await button(dialog, 'Save').click();
      await expect(page.getByText('Move-out recorded')).toBeVisible();
      await expect(moves).toContainText(`Moved out ${shortDate(days.ago(2))}`);
      expect(await onLease(id)).toEqual(['Alex Rivera (primary)']);
      await looksRight(page);
      await button(moves, 'Undo move-out').click();
      await button(dialog, 'Undo move-out').click();
      await expect(page.getByText('Move-out undone')).toBeVisible();
      expect(await onLease(id)).toEqual(['Alex Rivera (primary)', 'Casey Rivera']);

      // The others left with them.
      await button(moves, 'Record move-out').click();
      await who.getByText('Everyone').click();
      await dialog.getByLabel('Moved out', { exact: true }).fill(inputDate(days.ago(1)));
      await looksRight(page);
      await button(dialog, 'Save').click();
      await expect(dialog).toHaveCount(0);
      await expect(moves).toContainText(`Moved out ${shortDate(days.ago(1))}`);
      expect(await read()).toMatchObject({ status: 'ENDED', moveOutDate: days.ago(1) });
      expect(await onLease(id)).toEqual(['Alex Rivera (primary)', 'Casey Rivera']);
      await looksRight(page);
    });
  });
