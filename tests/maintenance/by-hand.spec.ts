import { expect, test, type Locator, type Page } from '@playwright/test';
import sharp from 'sharp';
import { connect } from '../../src/lib/db/connect';
import { office, PASSWORD } from '../homes/office';
import { fits, seen, signInTo } from '../lease-create/editor';
import { rented } from '../leases/rented';

/** Repairs and whoever does them, written down, put right and taken away by a manager. */
const db = connect();
test.afterAll(() => db.$disconnect());

const photo = async (name: string) => ({
  name,
  mimeType: 'image/jpeg',
  buffer: await sharp({ create: { width: 640, height: 480, channels: 3, background: '#c96' } })
    .jpeg()
    .toBuffer(),
});
/** As a person sees it, and as an accessibility check does. */
async function check(page: Page) {
  await seen(page);
  await fits(page);
}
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
const button = (within: Page | Locator, name: string) =>
  within.getByRole('button', { name, exact: true });
const asked = (page: Page, name: string) => page.getByRole('dialog', { name });
/** One thing out of a menu. */
async function choose(page: Page, menu: string, entry: string) {
  await button(page, menu).click();
  await button(page, entry).and(page.locator(':visible')).click();
}
/** A day as a date field holds it, some days from today. */
const day = (away: number) => new Date(Date.now() + away * 86_400_000).toISOString().slice(0, 10);

for (const [width, height] of [
  [1440, 900],
  [390, 844],
])
  test.describe(`repairs by hand at ${width}px`, () => {
    test.use({ viewport: { width, height } });
    test.describe.configure({ timeout: 90_000 });

    test('one that was written down can be put right in every part, and deleted', async ({
      page,
      browser,
    }) => {
      const home = await rented(db);
      const { organizationId, propertyId, unitId, tenantId } = home;
      await signInTo(page, '/maintenance', home.email, PASSWORD);
      await page.getByRole('link', { name: 'New repair', exact: true }).first().click();

      // It is in none of the homes, and one of the tenants told of it.
      const form = page.getByRole('form', { name: 'New repair' });
      const asks = (name: string) => form.getByLabel(name, { exact: true });
      await page.waitForLoadState('networkidle');
      await asks('Location').selectOption('Maple Court · Whole building');
      await asks('Reported by').selectOption('Alex Rivera');
      await asks('Date reported').fill(day(-3));
      await asks('Title').fill('Hall light flickers');
      await asks('Vendor').fill('Bright  Sparks');
      await form.getByLabel('Repair photo').setInputFiles(await photo('hall.jpg'));
      await check(page);
      await button(form, 'Save repair').click();
      await expect(form.getByRole('status')).toContainText('Repair recorded.');
      await form.getByRole('link', { name: 'Back to repairs' }).click();
      const ticket = page.getByRole('article').filter({ hasText: 'Hall light flickers' });
      await expect(page.getByRole('region', { name: 'Assigned' }).locator(ticket)).toContainText(
        /Maple Court · Whole building.*Bright Sparks.*1 photo/,
      );
      await check(page);

      // Whoever told of it can follow it.
      const alex = await home.signsIn(browser, { width, height });
      await open(alex, '/repairs');
      const card = alex.getByRole('article').filter({ hasText: 'Hall light flickers' });
      await expect(card).toContainText(/Whole building.*Bright Sparks/);
      const shot = card.getByRole('img', { name: 'Hall light flickers, photo 1' });
      const loaded = () => shot.evaluate((image: HTMLImageElement) => image.naturalWidth);
      await expect.poll(loaded).toBeGreaterThan(0);
      await check(alex);

      // What the office wrote on it can be worded better, and taken back.
      await ticket.getByRole('link', { name: 'Hall light flickers' }).click();
      const field = (name: string) => page.getByLabel(name, { exact: true });
      await expect(field('Location')).toHaveValue(`property:${propertyId}`);
      await page.waitForLoadState('networkidle');
      const activity = page.getByRole('region', { name: /^Activity/ });
      await page.getByLabel('Comment to Alex').fill('Al comes on Monday');
      await button(page, 'Post comment').click();
      await told(page, 'Comment added.');
      await choose(page, 'More for “Al comes on Monday”', 'Edit');
      const dialog = asked(page, 'Edit comment');
      await dialog.getByLabel('Comment').fill('Al comes on Tuesday');
      await check(page);
      await button(dialog, 'Save').click();
      await told(page, 'Comment saved');
      await expect(activity).toContainText(/Edited.*Al comes on Tuesday/);
      await alex.reload();
      await expect(card).toContainText(/Manager: Al comes on Tuesday.*Edited/);
      await check(alex);
      await choose(page, 'More for “Al comes on Tuesday”', 'Delete');
      await button(asked(page, 'Delete this comment?'), 'Delete').click();
      await expect(activity).not.toContainText('Al comes');
      await expect(page.locator('[data-activity]')).toBeFocused();
      await told(page, 'Comment deleted');
      await alex.reload();
      await expect(card).not.toContainText('Al comes');

      // It was in a home after all, and it is done.
      await field('Location').selectOption('Maple Court · Unit 2A');
      await field('Date reported').fill(day(-5));
      await field('Vendor').fill('');
      await field('Status').selectOption('Done');
      await field('Finished on').fill(day(3));
      await button(page, 'Save changes').click();
      await expect(field('Finished on')).toHaveAttribute('aria-invalid', 'true');
      await expect(field('Finished on')).toBeFocused();
      await check(page);
      await field('Finished on').fill(day(-1));
      await button(page, 'Save changes').click();
      await told(page, 'Repair saved.');
      await expect(activity).toContainText('Whole building → Unit 2A');
      await expect(activity).toContainText('Vendor removed · Bright Sparks');
      const saved = await db.maintenanceRequest.findFirstOrThrow({
        where: { organizationId },
        include: { photos: { include: { document: true } } },
      });
      expect(saved).toMatchObject({
        ...{ unitId, tenantId, status: 'DONE', vendorId: null, vendorName: null },
        // Its photo is in that home now, too.
        photos: [{ document: { unitId, propertyId: null } }],
      });
      expect(saved.createdAt.toISOString().slice(0, 10)).toBe(day(-5));
      expect(saved.completedAt?.toISOString().slice(0, 10)).toBe(day(-1));

      // The photo goes on its own, the repair with everything on it.
      await choose(page, 'More for hall.jpg', 'Delete');
      await button(asked(page, 'Delete hall.jpg?'), 'Delete').click();
      await told(page, 'hall.jpg deleted');
      await expect(page.getByText('Photos · none added')).toBeVisible();
      await page.getByLabel('Choose repair photo').setInputFiles(await photo('lamp.jpg'));
      await button(page, 'Upload photo').click();
      await told(page, 'Photo uploaded.');
      await button(page, 'Delete repair').click();
      const question = asked(page, 'Delete this repair?');
      await expect(question).toContainText('This also deletes 1 photo. It can’t be undone.');
      await check(page);
      await button(question, 'Delete repair').click();
      await expect(page).toHaveURL(/\/maintenance$/);
      await expect(page.getByRole('heading', { name: 'No repairs yet' })).toBeVisible();
      await check(page);
      expect(await db.maintenanceRequest.count({ where: { organizationId } })).toBe(0);
      expect(await db.document.count({ where: { organizationId } })).toBe(0);
      await alex.reload();
      await expect(alex.getByText('None open')).toBeVisible();
      await alex.context().close();
    });

    test('what a tenant reported stays theirs, and is cancelled instead', async ({ page }) => {
      const { email, organizationId, propertyId, unitId, tenantId } = await rented(db);
      const { userId: actorId } = await db.tenant.findUniqueOrThrow({ where: { id: tenantId } });
      const { id } = await db.maintenanceRequest.create({
        data: {
          ...{ organizationId, propertyId, unitId, tenantId, title: 'No heat' },
          events: {
            create: [
              { kind: 'CREATED', toStatus: 'NEW', actorId },
              { kind: 'COMMENT', body: 'It is 50 degrees in here.', actorId },
            ],
          },
        },
      });
      await signInTo(page, `/maintenance/${id}/edit`, email, PASSWORD);
      await expect(page.getByText('It is 50 degrees in here.')).toBeVisible();
      await expect(page.getByRole('button', { name: /^More for/ })).toHaveCount(0);
      await expect(page.getByLabel('Reported by', { exact: true })).toHaveCount(0);
      await expect(page.getByLabel('Date reported')).toHaveCount(0);

      await button(page, 'Delete repair').click();
      const refusal = asked(page, 'This repair can’t be deleted');
      await expect(refusal).toContainText(
        'Alex Rivera reported it, so it stays on record. Set its status to Cancelled instead.',
      );
      await check(page);
      await button(refusal, 'Close').last().click();
      await expect(button(page, 'Delete repair')).toBeFocused();
      await page.getByLabel('Status', { exact: true }).selectOption('Cancelled');
      await button(page, 'Save changes').click();
      await button(asked(page, 'Cancel this repair?'), 'Save and cancel repair').click();
      await told(page, 'Repair saved.');
      await check(page);
      const { status } = await db.maintenanceRequest.findUniqueOrThrow({ where: { id } });
      expect(status).toBe('CANCELLED');
    });

    test('a boiler is serviced, and a roof is not yet', async ({ page }) => {
      const { email, organizationId, propertyId } = await office(db);
      const beside = (name: string) => page.getByRole('complementary', { name, exact: true });
      await signInTo(page, '/properties?add=repair', email, PASSWORD);
      const picker = beside('Repair');
      await picker.getByRole('searchbox').fill('whole');
      await check(page);
      await picker.getByRole('button', { name: /^Maple Court.*Whole building/ }).click();

      // The day and the cost in one step, for something that is done.
      const building = beside('Maple Court · Whole building');
      await building.getByRole('textbox', { name: 'What' }).fill('Boiler service');
      await building.getByText('Done', { exact: true }).click();
      await building.getByLabel('Done on').fill(day(-2));
      await building.getByRole('textbox', { name: 'Cost' }).fill('240');
      await building.getByLabel('Who').fill('Warm Homes');
      await check(page);
      await button(building, 'Save repair').click();
      await told(page, 'Repair recorded');
      await expect(building.getByText('None open')).toBeVisible();
      const [cost] = await db.expense.findMany({ where: { organizationId } });
      expect(cost).toMatchObject({
        ...{ propertyId, description: 'Boiler service', vendor: 'Warm Homes' },
        occurredOn: new Date(`${day(-2)}T00:00:00Z`),
      });
      expect(Number(cost.amount)).toBe(240);

      // Something that waits stands with the homes, and on Today.
      await button(building, 'New').click();
      await building.getByRole('textbox', { name: 'What' }).fill('Roof leaks');
      await building.getByText('Urgent', { exact: true }).click();
      await building.getByLabel('Reported by').selectOption('Dana Das');
      await button(building, 'Save repair').click();
      await told(page, 'Repair recorded');
      await open(page, '/properties?look=repairs');
      await expect(
        page.getByRole('link', { name: /^Maple Court · Whole building, / }),
      ).toContainText('Roof leaks');
      await check(page);
      await open(page, '/properties?look=repairs&view=list&only=urgent');
      const row = page.getByRole('row').filter({ hasText: 'Maple Court · Whole building' });
      await expect(row).toContainText('1 open');
      await check(page);
      await open(page, '/dashboard');
      await expect(page.getByRole('main')).toContainText('Roof leaks');
      await check(page);
      await button(page, 'Assign: Maple Court · Whole building').click();
      await building.getByLabel('Booked for').fill(day(4));
      await building.getByLabel('Who').fill('warm homes');
      await check(page);
      await button(building, 'Save repair').click();
      await told(page, 'Repair saved');
      await expect(building.getByText('Roof leaks')).toBeVisible();
      await expect(button(page, 'Assign: Maple Court · Whole building')).toHaveCount(0);
      const roof = await db.maintenanceRequest.findFirstOrThrow({
        where: { organizationId, title: 'Roof leaks' },
      });
      expect(roof).toMatchObject({
        ...{ propertyId, unitId: null, status: 'ASSIGNED', vendorName: 'Warm Homes' },
        bookedFor: new Date(`${day(4)}T00:00:00Z`),
      });
    });

    test('vendors are listed once, with how to reach them', async ({ page }) => {
      const { email, organizationId, propertyId } = await office(db);
      await signInTo(page, '/maintenance', email, PASSWORD);
      await page.getByRole('link', { name: 'Vendors', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'No vendors yet' })).toBeVisible();
      await check(page);
      await page.getByRole('link', { name: 'Add vendor' }).first().click();
      const adding = asked(page, 'Add vendor');
      const says = (name: RegExp) => adding.getByLabel(name);
      await says(/^Name/).fill('Pipe Works');
      await says(/^Trade/).fill('Plumbing');
      await says(/^Phone/).fill('(512) 555-0160');
      await says(/^Email/).fill('nobody');
      await button(adding, 'Add vendor').click();
      await expect(says(/^Email/)).toBeFocused();
      await check(page);
      await says(/^Email/).fill('Office@PipeWorks.example');
      await button(adding, 'Add vendor').click();
      await told(page, 'Vendor added');
      const row = (name: string) => page.getByRole('row').filter({ hasText: name });
      await expect(row('Pipe Works')).toContainText(
        /Plumbing.*\(512\) 555-0160.*office@pipeworks\.example/,
      );
      await expect(page).toHaveURL(/\/maintenance\/vendors$/);

      // A repair that names them in other letters is theirs. A second spelling is another vendor.
      const works = async (title: string, vendor: string) => {
        await open(page, `/maintenance/new?propertyId=${propertyId}&whole=1`);
        await page.getByLabel('Title', { exact: true }).fill(title);
        await page.getByLabel('Vendor', { exact: true }).fill(vendor);
        await button(page, 'Save repair').click();
        await expect(page.getByRole('form').getByRole('status')).toContainText('Repair recorded.');
      };
      await works('Drain is slow', 'pipe works');
      await works('Tap in the yard drips', 'Pipeworks Inc');
      await open(page, '/maintenance/vendors');
      await expect(row('Pipeworks Inc')).toContainText('1 open');
      await check(page);
      await choose(page, 'Actions for Pipeworks Inc', 'Edit');
      const editing = asked(page, 'Edit vendor');
      await editing.getByLabel(/^Name/).fill('PIPE WORKS');
      await button(editing, 'Save').click();
      await expect(editing.getByRole('alert')).toHaveText(
        'Pipe Works is on the list already. Merge the two instead.',
      );
      await check(page);
      await button(editing, 'Cancel').click();
      await choose(page, 'Actions for Pipeworks Inc', 'Merge');
      const merging = asked(page, 'Merge Pipeworks Inc');
      await expect(merging).toContainText('1 repair will go to the other vendor.');
      await merging.getByLabel('Into').selectOption('Pipe Works');
      await check(page);
      await button(merging, 'Merge').click();
      await told(page, 'Pipeworks Inc merged into Pipe Works');
      await expect(row('Pipeworks Inc')).toHaveCount(0);
      await expect(row('Pipe Works')).toContainText('2 open');

      // Another name is on their repairs at once, and stays there when they leave the list.
      await choose(page, 'Actions for Pipe Works', 'Edit');
      await editing.getByLabel(/^Name/).fill('Pipe Works of Austin');
      await button(editing, 'Save').click();
      await expect(button(page, 'Actions for Pipe Works of Austin')).toBeFocused();
      await told(page, 'Vendor saved');
      await choose(page, 'Actions for Pipe Works of Austin', 'Delete');
      const leaving = asked(page, 'Delete Pipe Works of Austin?');
      await expect(leaving).toContainText('The name stays on 2 repairs.');
      await check(page);
      await button(leaving, 'Delete vendor').click();
      await told(page, 'Pipe Works of Austin deleted');
      await expect(page.getByRole('heading', { name: 'No vendors yet' })).toBeVisible();
      await open(page, '/maintenance');
      await expect(page.getByRole('article')).toHaveCount(2);
      for (const ticket of await page.getByRole('article').all())
        await expect(ticket).toContainText('Pipe Works of Austin');
      expect(await db.vendor.count({ where: { organizationId } })).toBe(0);
    });
  });
