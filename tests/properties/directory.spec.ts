import { PrismaClient } from '@prisma/client';
import { expect, test, type Page } from '@playwright/test';
import { fits, signInTo } from '../lease-create/builder';

/** The properties as cards and as a table, and adding one from there. */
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

const directory = (page: Page) =>
  page.getByRole('region', { name: 'Property directory', exact: true });
const noMatch = (page: Page) =>
  page.getByRole('heading', { name: 'No properties match this view' });

/** Opens the form from the list, which it goes back to. */
async function openForm(page: Page) {
  const add = page.getByRole('link', { name: 'Add property', exact: true });
  // While the list loads, the button doesn't know about it yet.
  await expect(add).toHaveAttribute('href', /returnTo=/);
  await add.click();
  await expect(page.getByRole('heading', { name: 'Add property', exact: true })).toBeVisible();
  return page.locator('main form');
}

for (const width of [1280, 390]) {
  test.describe(`${width}px properties`, () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 1000 } });

    test('are filtered, searched and listed', async ({ page }) => {
      const properties = await db.property.findMany({
        where: { organizationId, archivedAt: null },
        include: { units: { where: { status: { not: 'ARCHIVED' } } } },
        orderBy: { name: 'asc' },
      });
      const units = properties.flatMap((property) => property.units);
      const occupied = units.filter((unit) => unit.status === 'OCCUPIED').length;
      const type = (name: string) => properties.filter((property) => property.type === name).length;

      await signInTo(page, '/properties');
      const cards = directory(page).getByRole('link');
      await expect(cards).toHaveCount(properties.length);
      await expect(directory(page).getByRole('heading', { level: 3 })).toHaveText(
        properties.map((property) => property.name),
      );
      await expect(
        page
          .getByRole('region', { name: 'Properties in this view' })
          .getByText(`${Math.round((occupied / units.length) * 100)}%`, { exact: true }),
      ).toBeVisible();
      await fits(page);
      await cards.first().click();
      await expect(page).toHaveURL(new RegExp(`/properties/${properties[0].id}$`));

      await page.goto('/properties');
      const filters = page.getByRole('navigation', { name: 'Property filters' });
      for (const [label, filter, count] of [
        ['Multi-unit', 'multi', type('MULTI_UNIT')],
        ['Single-unit', 'single', type('SINGLE_UNIT')],
        [
          'Has vacancies',
          'vacancies',
          properties.filter(({ units }) => units.some((unit) => unit.status !== 'OCCUPIED')).length,
        ],
      ] as const) {
        const link = filters.getByRole('link', { name: new RegExp(`^${label}`) });
        await link.click();
        await expect(page).toHaveURL(new RegExp(`filter=${filter}`));
        await expect(cards).toHaveCount(count);
        await expect(link).toHaveAttribute('aria-current', 'page');
      }
      await filters.getByRole('link', { name: /^Archived/ }).click();
      await expect(noMatch(page)).toBeVisible();
      await page.getByRole('link', { name: 'Clear filters' }).click();
      await expect(page).toHaveURL(/\/properties$/);
      await expect(cards).toHaveCount(properties.length);

      const search = page.getByRole('searchbox', { name: 'Search by name or address' });
      await search.fill('Cedar');
      await search.press('Enter');
      await expect(page).toHaveURL(/q=Cedar$/);
      await expect(cards).toHaveCount(1);
      await search.fill('No such property');
      await search.press('Enter');
      await expect(noMatch(page)).toBeVisible();
      await fits(page);
      await page.getByRole('link', { name: 'Clear filters' }).click();
      await expect(page).toHaveURL(/\/properties$/);

      // There is no room for the table on a phone, which keeps the cards.
      const rows = page.getByRole('table', { name: 'Properties' }).getByRole('row');
      if (width === 390) {
        await page.goto('/properties?view=list');
        await expect(cards).toHaveCount(properties.length);
        await expect(rows).toHaveCount(0);
      } else {
        await page.getByRole('link', { name: 'List', exact: true }).click();
        await expect(rows).toHaveCount(properties.length + 1);
      }
      await fits(page);
    });

    test('are added from the list, or not after all', async ({ page }) => {
      const list = '/properties?view=list&filter=multi&q=Maple';
      const backOnList = () =>
        expect(page).toHaveURL((url) => {
          const { view, filter, q } = Object.fromEntries(url.searchParams);
          return url.pathname === '/properties' && `${view} ${filter} ${q}` === 'list multi Maple';
        });
      await signInTo(page, list);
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
      await backOnList();
      form = await openForm(page);
      await expect(form.getByLabel('City', { exact: true })).toHaveValue('');
      await form.getByRole('link', { name: 'Cancel', exact: true }).click();
      await backOnList();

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
    });
  });
}
