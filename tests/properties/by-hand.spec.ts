import { expect, test, type Page } from '@playwright/test';
import { connect } from '../../src/lib/db/connect';
import { office, PASSWORD } from '../homes/office';
import { fits, seen, signInTo } from '../lease-create/editor';

/** Homes that were written down wrong, are no longer let, or should not be there at all. */
const db = connect();
test.afterAll(() => db.$disconnect());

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
  const toast = page.getByRole('status').filter({ hasText: words });
  await toast.getByRole('button', { name: 'Dismiss' }).click();
  await expect(toast).toHaveCount(0);
}
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const asked = (page: Page, name: string) => page.getByRole('dialog', { name });

for (const [width, height] of [
  [1440, 900],
  [390, 844],
])
  test.describe(`homes by hand at ${width}px`, () => {
    test.use({ viewport: { width, height } });

    test('what a home is and asks for can be put right in its panel and on its page', async ({
      page,
    }) => {
      const { email, propertyId, vacant, late } = await office(db);
      await db.unit.update({ where: { id: vacant }, data: { listedRent: null } });
      await signInTo(page, `/properties?home=${vacant}`, email, PASSWORD);
      const home = page.getByRole('complementary', { name: 'Maple Court 1B' });

      // No rent is asked for yet: the way there begins at that field.
      await home.getByRole('button', { name: 'Set asking rent' }).click();
      const rent = home.getByRole('textbox', { name: 'Asking rent' });
      await expect(rent).toBeVisible();
      if (width > 900) await expect(rent).toBeFocused();
      await rent.fill('a lot');
      await home.getByRole('button', { name: 'Save unit' }).click();
      await expect(rent).toHaveAttribute('aria-invalid', 'true');
      await expect(rent).toBeFocused();
      await rent.fill('$1,950');
      await home.getByRole('combobox', { name: 'Status' }).selectOption('Turnover');
      await home.getByRole('textbox', { name: 'Amenities' }).fill('Dishwasher, parking');
      await home.getByRole('checkbox', { name: 'Balcony or patio' }).check();
      await check(page);
      await home.getByRole('button', { name: 'Save unit' }).click();
      await told(page, 'Unit saved');
      await expect(home.getByText('$1,950')).toBeVisible();
      expect(await db.unit.findUniqueOrThrow({ where: { id: vacant } })).toMatchObject({
        status: 'TURNOVER',
        amenities: ['Dishwasher', 'parking'],
        hasBalconyPatio: true,
      });

      // The menu leads to the same form, also for a home that is let; its status follows the lease.
      await open(page, `/properties?home=${late.unitId}`);
      const let_ = page.getByRole('complementary', { name: 'Maple Court 2B' });
      await let_.getByLabel(/^More about/).click();
      await button(page, 'Edit').click();
      await expect(let_.getByRole('textbox', { name: 'Unit number' })).toHaveValue('2B');
      await expect(let_.getByRole('combobox', { name: 'Status' })).toHaveCount(0);

      // On the page of the home it is a dialog.
      await open(page, `/properties/${propertyId}?unit=${late.unitId}`);
      const facts = page.locator('#unit-facts');
      await facts.getByRole('button', { name: 'Edit unit' }).click();
      const dialog = asked(page, 'Edit unit');
      await dialog.getByRole('textbox', { name: 'Unit number' }).fill('1B');
      await dialog.getByRole('spinbutton', { name: 'Bedrooms' }).fill('3');
      await check(page);
      await button(page, 'Save').click();
      await expect(dialog.getByRole('alert')).toContainText('already has a unit with that number');
      await dialog.getByRole('textbox', { name: 'Unit number' }).fill('2C');
      await button(page, 'Save').click();
      await expect(dialog).toHaveCount(0);
      await expect(facts.getByRole('button', { name: 'Edit unit' })).toBeFocused();
      await told(page, 'Unit saved');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Maple Court · Unit 2C');
      await expect(facts.getByText('3', { exact: true })).toBeVisible();
      await check(page);
    });

    test('a home that is no longer let leaves the lists, and comes back', async ({ page }) => {
      const { email, propertyId, vacant, paid } = await office(db);
      await signInTo(page, `/properties/${propertyId}?unit=${paid.unitId}`, email, PASSWORD);

      // Not while somebody lives there.
      await button(page, 'Archive unit').click();
      await asked(page, 'Archive Unit 2A?').getByRole('button', { name: 'Archive unit' }).click();
      await expect(asked(page, 'Archive Unit 2A?').getByRole('alert')).toHaveText(
        'End the active lease before archiving this unit',
      );
      await button(page, 'Cancel').click();

      await open(page, `/properties/${propertyId}?unit=${vacant}`);
      await button(page, 'Archive unit').click();
      await check(page);
      await asked(page, 'Archive Unit 1B?').getByRole('button', { name: 'Archive unit' }).click();
      await told(page, 'Unit archived');
      await expect(button(page, 'Restore unit')).toBeVisible();
      await expect(page.getByRole('link', { name: 'Create lease' })).toHaveCount(0);
      await check(page);

      // The building says that there is one, and leads to where it is.
      await open(page, `/properties/${propertyId}`);
      await expect(page.getByRole('link', { name: 'Open unit 1B' })).toHaveCount(0);
      await check(page);
      await page.getByRole('link', { name: /^1 archived/ }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'Archived' })).toBeVisible();
      await expect(page.getByRole('row').filter({ hasText: 'Unit 1B' })).toContainText(
        'Maple Court',
      );
      await check(page);
      await page.getByRole('button', { name: /^Restore .*Unit 1B/ }).click();
      await told(page, 'Unit restored');
      await expect(page.getByRole('heading', { name: 'Nothing archived' })).toBeVisible();
      await check(page);
      expect((await db.unit.findUniqueOrThrow({ where: { id: vacant } })).status).toBe('VACANT');
    });

    test('a building added by mistake can be deleted, one with leases is kept', async ({
      page,
    }) => {
      const { email, organizationId, propertyId } = await office(db);
      const wrong = await db.property.create({
        data: {
          ...{ organizationId, name: 'Wrong Way', street: '7 Wrong Way', city: 'Austin' },
          ...{ state: 'TX', postalCode: '78701', type: 'MULTI_UNIT' },
          units: { create: { number: '1', status: 'VACANT' } },
        },
        include: { units: true },
      });
      await signInTo(page, `/properties/${wrong.id}?unit=${wrong.units[0].id}`, email, PASSWORD);
      await button(page, 'Delete unit').click();
      await expect(asked(page, 'Delete Unit 1?')).toContainText('This can’t be undone.');
      await expect(button(page, 'Cancel')).toBeFocused();
      await check(page);
      await asked(page, 'Delete Unit 1?').getByRole('button', { name: 'Delete unit' }).click();
      await told(page, 'Unit deleted');
      await expect(page).toHaveURL(new RegExp(`/properties/${wrong.id}$`));
      await expect(page.getByText('No units').and(page.locator(':visible')).first()).toBeVisible();
      await check(page);

      // Without a home it still stands among the others, and the first home is one press away.
      await open(page, '/properties');
      await check(page);
      await page.getByRole('link', { name: 'Add unit to Wrong Way' }).click();
      const adding = asked(page, 'Add unit');
      await adding.getByLabel('Unit number').fill('9');
      await adding.getByRole('button', { name: 'Save unit' }).click();
      await expect(adding).toHaveCount(0);
      await expect(
        page
          .getByRole('link', { name: /unit 9/i })
          .and(page.locator(':visible'))
          .first(),
      ).toBeVisible();

      await button(page, 'Delete property').click();
      const sure = asked(page, 'Delete Wrong Way?');
      await expect(sure).toContainText('This also deletes 1 unit. It can’t be undone.');
      await sure.getByRole('button', { name: 'Delete property' }).click();
      await told(page, 'Property deleted');
      await expect(page).toHaveURL(/\/properties$/);
      await expect(page.getByRole('link', { name: 'Wrong Way' })).toHaveCount(0);
      expect(await db.property.count({ where: { id: wrong.id } })).toBe(0);

      // What holds leases and money stays on record.
      await open(page, `/properties/${propertyId}`);
      await button(page, 'Delete property').click();
      const kept = asked(page, 'Maple Court can’t be deleted');
      await expect(kept).toContainText('It still has 3 leases.');
      await check(page);
      await button(page, 'Cancel').click();
      await expect(button(page, 'Delete property')).toBeFocused();
    });
  });
