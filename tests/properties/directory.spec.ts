import { PrismaClient } from '@prisma/client';
import { expect, test, type Page } from '@playwright/test';
import { fits, signInTo } from '../lease-create/builder';

/** Every building with its homes, and adding one from anywhere. */
const db = new PrismaClient();
const organizationId = 'seed-rocket-rental';
const madeHere = 'Directory test';
const remove = () =>
  db.property.deleteMany({ where: { organizationId, name: { startsWith: madeHere } } });
test.beforeAll(remove);
test.afterAll(async () => {
  await remove();
  await db.$disconnect();
});

/** Opens the form for a new home from the menu that is on every page. */
async function openForm(page: Page) {
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('link', { name: 'Home', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'New home', level: 1 })).toBeVisible();
  return page.locator('main form');
}

for (const width of [1280, 390]) {
  test.describe(`${width}px properties`, () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 1000 } });

    test('stand with all of their homes', async ({ page }) => {
      const properties = await db.property.findMany({
        where: { organizationId, archivedAt: null },
        include: { units: { where: { status: { not: 'ARCHIVED' } } } },
        orderBy: { name: 'asc' },
      });
      const homes = properties.reduce((sum, { units }) => sum + units.length, 0);
      await signInTo(page, '/properties');
      for (const { id, name, units } of properties) {
        const building = page.getByRole('region', { name, exact: true });
        await expect(building.getByRole('listitem')).toHaveCount(units.length);
        await expect(building.getByRole('link', { name, exact: true })).toHaveAttribute(
          'href',
          `/properties/${id}`,
        );
      }
      await fits(page);

      // Every home counts once.
      const filter = page.getByRole('group', { name: 'Filter' }).getByRole('button');
      const counts = (await filter.locator('b').allTextContents()).map(Number);
      expect(counts.reduce((sum, count) => sum + count, 0)).toBe(homes);
      // A phone shows the buildings; the list is there for whoever is sent to it.
      if (width === 390) await page.goto('/properties?view=list');
      else await page.getByRole('button', { name: 'List', exact: true }).click();
      await expect(page).toHaveURL(/\/properties\?view=list$/);
      const rows = page.getByRole('rowheader');
      await expect(rows).toHaveCount(homes);
      await fits(page);
      for (const [index, count] of counts.entries()) {
        await filter.nth(index).click();
        await expect(rows).toHaveCount(count);
        await filter.nth(index).click();
      }
    });

    test('are added from anywhere, or not after all', async ({ page }) => {
      await signInTo(page, '/tenants');
      let form = await openForm(page);
      await form.getByLabel('City', { exact: true }).fill('Kept city');
      await form.getByLabel('Number of units').fill('2');
      await form.getByRole('button', { name: 'Save property', exact: true }).click();
      await expect(form.getByText('Property name is required', { exact: true })).toBeVisible();
      await expect(form.getByLabel('Property name')).toBeFocused();
      await expect(form.getByLabel('City', { exact: true })).toHaveValue('Kept city');
      await form.getByRole('button', { name: 'Save property', exact: true }).focus();
      await page.keyboard.press('Shift+Tab');
      await expect(form.getByRole('link', { name: 'Cancel', exact: true })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\/properties$/);
      form = await openForm(page);
      await expect(form.getByLabel('City', { exact: true })).toHaveValue('');
      await form.getByRole('link', { name: 'Cancel', exact: true }).click();
      await expect(page).toHaveURL(/\/properties$/);

      const type = width === 390 ? 'SINGLE_UNIT' : 'MULTI_UNIT';
      form = await openForm(page);
      const name = `${madeHere} ${type} ${Date.now()}`;
      await form.getByLabel('Property name', { exact: true }).fill(name);
      await form.getByRole('combobox', { name: 'Type', exact: true }).selectOption(type);
      await form.getByLabel('Street address', { exact: true }).fill('73 Test Lane');
      await form.getByLabel('City', { exact: true }).fill('Austin');
      await form.getByLabel('State', { exact: true }).fill('TX');
      await form.getByLabel('ZIP', { exact: true }).fill('78704');
      if (type === 'MULTI_UNIT') await form.getByLabel('Number of units').fill('2');
      // It can't be sent twice while the answer takes its time.
      let answer!: () => void;
      const waiting = new Promise<void>((resolve) => {
        answer = resolve;
      });
      await page.route('**/properties/new**', async (route) => {
        if (route.request().method() === 'POST') await waiting;
        await route.continue();
      });
      await form
        .getByRole('button', { name: 'Save property', exact: true })
        .click({ noWaitAfter: true });
      await expect(form.getByRole('button', { name: 'Saving…', exact: true })).toBeDisabled();
      answer();
      await expect(page).toHaveURL(/\/properties\/[^/?]+$/);
      await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
      const saved = await db.property.findFirstOrThrow({
        where: { organizationId, name },
        include: { units: true },
      });
      expect(page.url()).toContain(saved.id);
      expect(saved.type).toBe(type);
      expect(saved.units.map((unit) => unit.isImplicit)).toEqual(
        type === 'MULTI_UNIT' ? [false, false] : [true],
      );
      // It stands with the others now, with nobody in it.
      await page.goto('/properties');
      await expect(
        page.getByRole('region', { name, exact: true }).getByRole('link', { name: /, Vacant$/ }),
      ).toHaveCount(saved.units.length);
      await fits(page);
    });
  });
}
