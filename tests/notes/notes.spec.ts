import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { hashPassword } from '../../src/lib/auth/password';
import { connect } from '../../src/lib/db/connect';
import { desktop, device, phone } from '../auth/by-email';
import { PASSWORD } from '../homes/office';
import { fits, seen, signInTo } from '../lease-create/editor';
import { rented } from '../leases/rented';
import { writeNote } from './write';

/** What the team writes down about homes, buildings and leases, and who reads it. */
const db = connect();
test.afterAll(() => db.$disconnect());

const button = (within: Page | Locator, name: string) =>
  within.getByRole('button', { name, exact: true });
/** The panel beside the homes. */
const beside = (page: Page, name: string) => page.getByRole('complementary', { name });
/** The card on a page, and its lines from the top. */
const card = (page: Page) => page.getByRole('region', { name: 'Notes', exact: true });
const lines = (within: Locator) => within.getByRole('listitem').locator('p');
/** A page of its own, once it reacts. */
async function open(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
}
/** The app says that it is done, and is told that this was read. */
async function told(page: Page, words: string) {
  const dismiss = page.getByRole('button', { name: 'Dismiss' });
  const toast = page.getByRole('status').filter({ hasText: words, has: dismiss });
  await toast.getByRole('button', { name: 'Dismiss' }).click();
  await expect(toast).toHaveCount(0);
}
/** As a person sees it, and as an accessibility check does. */
async function check(page: Page) {
  await seen(page);
  await fits(page);
}

for (const [kind, viewport] of [
  ['computer', desktop],
  ['phone', phone],
] as const)
  test.describe(`on a ${kind}`, () => {
    test.use({ viewport });
    test.describe.configure({ timeout: 120_000 });

    test('homes, buildings and leases have notes that only the team reads', async ({
      page,
      browser,
    }) => {
      const { organizationId, propertyId, email, vacant, id, unitId, signsIn } = await rented(db);
      const before = new Date(Date.now() - 3 * 86_400_000);
      await db.note.createMany({
        data: ['Key 14 opens it', 'New boiler', 'Painted white'].map((body, n) => ({
          ...{ organizationId, propertyId, unitId: vacant, authorName: 'Jo Park', body },
          createdAt: new Date(before.getTime() + n),
        })),
      });

      // Beside the homes stand the latest three.
      await signInTo(page, `/properties?home=${vacant}`, email, PASSWORD);
      await page.waitForLoadState('networkidle');
      const home = beside(page, 'Maple Court 1B');
      await expect(lines(home)).toHaveText(['Painted white', 'New boiler', 'Key 14 opens it']);
      await button(home, 'Add note').click();
      await check(page);
      await page.keyboard.press('Escape');
      await expect(button(home, 'Add note')).toBeFocused();
      await writeNote(page, 'Shut-off valve:\nbehind the washer', home);
      await expect(button(home, 'Add note')).toBeFocused();
      await told(page, 'Note added');
      await expect(lines(home)).toHaveText([
        /^Shut-off valve:\s+behind/,
        'Painted white',
        'New boiler',
      ]);
      await check(page);

      // All of them are on its page, where they are put right as well.
      await home.getByRole('link', { name: 'All 4 notes' }).click();
      await expect(page).toHaveURL(new RegExp(`/properties/${propertyId}\\?unit=${vacant}#notes$`));
      await page.waitForLoadState('networkidle');
      await expect(card(page)).toBeInViewport();
      await expect(lines(card(page))).toHaveCount(4);
      await button(page, 'More for “New boiler”').click();
      await button(page, 'Edit').and(page.locator(':visible')).click();
      const editing = page.getByRole('dialog', { name: 'Edit note' });
      await editing.getByLabel('Note').fill('New boiler, warranty until 2034');
      await button(editing, 'Save').click();
      await told(page, 'Note saved');
      await expect(card(page)).toContainText(/New boiler, warranty until 2034.*Jo Park · Edited/);
      await button(page, 'More for “Painted white”').click();
      await button(page, 'Delete').and(page.locator(':visible')).click();
      await button(page.getByRole('dialog', { name: 'Delete this note?' }), 'Delete').click();
      await told(page, 'Note deleted');
      await expect(lines(card(page))).toHaveText([
        ...[/^Shut-off valve/, 'New boiler, warranty until 2034', 'Key 14 opens it'],
      ]);
      await check(page);

      // The building has its own, and so has a lease.
      await open(page, `/properties?home=${propertyId}`);
      await writeNote(page, 'Roof done in 2024', beside(page, 'Maple Court · Whole building'));
      await told(page, 'Note added');
      await open(page, `/properties/${propertyId}`);
      await expect(lines(card(page))).toHaveText(['Roof done in 2024']);
      await check(page);
      await open(page, `/leases/${id}`);
      await writeNote(page, 'Pays by check', card(page));
      await told(page, 'Note added');
      await expect(lines(card(page))).toHaveText(['Pays by check']);
      await check(page);

      // Whoever looks after repairs reads and writes what is about a home. A lease isn’t theirs.
      const hank = `hank-${randomUUID()}@example.test`;
      await db.user.create({
        data: {
          ...{ organizationId, name: 'Hank Helper', email: hank, role: 'HELPER' },
          ...{ areas: ['REPAIRS'], passwordHash: await hashPassword(PASSWORD) },
        },
      });
      const theirs = await device(browser, viewport);
      await signInTo(theirs, `/properties?home=${unitId}`, hank, PASSWORD);
      await theirs.waitForLoadState('networkidle');
      const rented2A = beside(theirs, 'Maple Court 2A');
      await expect(rented2A).not.toContainText('Pays by check');
      await writeNote(theirs, 'Dog barks at the door', rented2A);
      await told(theirs, 'Note added');
      await expect(rented2A).toContainText(/Dog barks at the door.*Hank Helper/);

      // Whoever lives there is shown none of it.
      const alex = await signsIn(browser, viewport);
      for (const path of ['/home', '/lease', '/repairs', '/messages']) {
        await open(alex, path);
        await expect(alex.locator('main')).not.toContainText(/Dog barks|Pays by check|Roof done/);
        expect(await alex.content()).not.toMatch(/Dog barks|Pays by check|Roof done/);
      }
    });
  });
