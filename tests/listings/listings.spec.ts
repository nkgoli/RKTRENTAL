import { expect, test, type Page } from '@playwright/test';
import sharp from 'sharp';
import { connect } from '../../src/lib/db/connect';
import { office, PASSWORD } from '../homes/office';
import { fits, seen, signInTo } from '../lease-create/editor';

/** From a home without tenants to its page for everybody, and to whoever writes because of it. */
const db = connect();
test.afterAll(() => db.$disconnect());

const beside = (page: Page, no: string) =>
  page.getByRole('complementary', { name: `Maple Court ${no}` });
/** As a person sees it, and as an accessibility check does. */
async function check(page: Page) {
  await seen(page);
  await fits(page);
}
const photo = async (name: string, background: string, [width, height] = [1200, 800]) => ({
  name,
  mimeType: 'image/jpeg',
  buffer: await sharp({ create: { width, height, channels: 3, background } })
    .jpeg()
    .toBuffer(),
});
/** Every picture that is shown has arrived. */
const pictures = (page: Page) =>
  expect
    .poll(() =>
      page
        .locator('main img:visible')
        .evaluateAll((all) => all.every((one) => (one as HTMLImageElement).naturalWidth > 0)),
    )
    .toBe(true);

for (const [width, height] of [
  [1440, 900],
  [390, 844],
])
  test.describe(`listings at ${width}px`, () => {
    test.use({ viewport: { width, height } });

    test('a home is listed, asked about, applied for and closed', async ({ page, browser }) => {
      const { email, vacant, organizationId } = await office(db);
      await db.unit.update({
        where: { id: vacant },
        data: { bedrooms: 2, bathrooms: '1.0', squareFeet: 900, amenities: ['Dishwasher'] },
      });
      await signInTo(page, '/leasing', email, PASSWORD);
      await page.getByRole('button', { name: 'List: Maple Court 1B' }).click();
      const home = beside(page, '1B');
      await expect(home.getByRole('heading', { name: 'New listing' })).toBeVisible();
      await expect(home.getByRole('textbox', { name: 'Rent' })).toHaveValue('1,900');
      await expect(home.getByRole('textbox', { name: /^Deposit/ })).toHaveValue('1,900');

      const add = home.getByLabel('Add photos');
      await add.setInputFiles({
        name: 'Plan.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.of(1),
      });
      await expect(home.getByText('Choose photos as JPG or PNG.')).toBeVisible();
      await add.setInputFiles([
        await photo('Living room.jpg', '#b9c8d6'),
        await photo('Kitchen.jpg', '#d9c9ae', [800, 1200]),
      ]);
      const [living, kitchen] = ['Living room.jpg', 'Kitchen.jpg'].map((name) =>
        home.getByRole('button', { name: new RegExp(`^${name}`) }),
      );
      await expect(kitchen).toHaveAccessibleName('Kitchen.jpg, number 2');
      // The first of them is what everybody sees first.
      await living.click();
      await living.click();
      await expect(kitchen).toHaveAccessibleName('Kitchen.jpg, number 1');
      await expect(living).toHaveAccessibleName('Living room.jpg, number 2');

      const text = home.getByRole('textbox', { name: /^Description/ });
      await text.fill('Two bright rooms. No kids.');
      await expect(home.getByText('“No kids” can break fair housing law.')).toBeVisible();
      await check(page);
      await text.fill('Two bright rooms.\n\nQuiet at night.');
      await expect(home.getByText('“No kids”')).toHaveCount(0);
      await home.getByRole('combobox', { name: /^Pets/ }).selectOption('Cats');
      await home.getByRole('textbox', { name: 'Rent' }).fill('');
      await home.getByRole('button', { name: 'Publish' }).click();
      await expect(home.getByText('Enter the rent.')).toBeVisible();
      await expect(home.getByRole('textbox', { name: 'Rent' })).toBeFocused();
      await home.getByRole('textbox', { name: 'Rent' }).fill('1,950');
      await home.getByRole('button', { name: 'Publish' }).click();
      await expect(page.getByText('Listing published')).toBeVisible();
      const href = (await home.getByRole('link', { name: 'View' }).getAttribute('href'))!;
      expect(href).toMatch(/^\/rent\/monthly(-\d+)?\/2-bed-apartment-in-austin-[a-z2-9]{4}$/);
      await check(page);

      // Nobody has to sign in for the rest.
      const theirs = await browser.newContext({ viewport: { width, height } });
      const visitor = await theirs.newPage();
      await visitor.goto(href);
      await expect(visitor).toHaveTitle('1 Maple St, Unit 1B | Monthly');
      await expect(visitor.getByRole('heading', { level: 1 })).toHaveText('1 Maple St, Unit 1B');
      await expect(visitor.getByText('Two bright rooms.')).toBeVisible();
      await expect(visitor.getByRole('complementary', { name: 'Price' })).toContainText('$1,950');
      await pictures(visitor);
      await check(visitor);

      await visitor.getByRole('link', { name: 'Photo 1 of 2' }).click();
      const viewer = visitor.getByRole('dialog', { name: 'Photos' });
      await expect(viewer.getByText('1 / 2')).toBeVisible();
      await seen(visitor);
      await visitor.keyboard.press('ArrowRight');
      await expect(viewer.getByText('2 / 2')).toBeVisible();
      await visitor.keyboard.press('Escape');
      await expect(viewer).toHaveCount(0);

      const price = visitor.getByRole('complementary', { name: 'Price' });
      await price.getByRole('link', { name: 'Ask' }).click();
      await expect(visitor.getByRole('heading', { level: 1 })).toHaveText('Ask a question');
      await visitor.getByRole('button', { name: 'Send' }).click();
      await expect(visitor.getByText('Enter your name.')).toBeVisible();
      await expect(visitor.getByRole('textbox', { name: 'Name' })).toBeFocused();
      await check(visitor);
      const grace = {
        name: 'Grace Turner',
        email: `grace-${organizationId.slice(-12)}@example.test`,
      };
      await visitor.getByRole('textbox', { name: 'Name' }).fill(grace.name);
      await visitor.getByRole('textbox', { name: 'Email' }).fill(grace.email);
      await visitor.getByRole('textbox', { name: 'Question' }).fill('Is there room for two cars?');
      await visitor.getByRole('button', { name: 'Send' }).click();
      await expect(visitor.getByRole('status')).toContainText('Question sent');
      await check(visitor);
      await visitor.getByRole('link', { name: 'Back to the home' }).click();

      await price.getByRole('link', { name: 'Apply' }).click();
      await expect(visitor.getByRole('heading', { level: 1 })).toHaveText('Apply');
      await visitor.getByRole('textbox', { name: 'Name' }).fill(grace.name);
      await visitor.getByRole('textbox', { name: 'Email' }).fill(grace.email);
      await visitor.getByRole('button', { name: 'Email me the link' }).click();
      await expect(visitor.getByRole('status')).toContainText('Check your inbox');
      await check(visitor);
      const opened = theirs.waitForEvent('page');
      await visitor.getByRole('link', { name: 'View email' }).click();
      const mail = await opened;
      await expect(mail.getByRole('heading', { level: 1 })).toHaveText(
        'Apply for 1 Maple St, Unit 1B',
      );
      await check(mail);
      const link = mail.frameLocator('iframe').getByRole('link', { name: 'Start application' });
      await visitor.goto(new URL((await link.getAttribute('href'))!).pathname);
      await expect(visitor.getByText('1 Maple St, Unit 1B')).toBeVisible();
      await expect(visitor.getByRole('textbox', { name: 'Full name' })).toHaveValue(grace.name);
      await visitor.getByRole('textbox', { name: 'Phone' }).fill('(512) 555-0199');
      await visitor.getByRole('textbox', { name: 'Monthly income before taxes' }).fill('6,200');
      const movesIn = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
      await visitor.getByLabel('Moving in').fill(movesIn);
      await visitor.getByRole('checkbox', { name: 'These details are accurate' }).check();
      await visitor.getByRole('button', { name: 'Apply' }).click();
      await expect(visitor.getByRole('heading', { name: 'Application received' })).toBeVisible();

      await page.goto(`/leasing?home=${vacant}`);
      await expect(home.getByRole('heading', { name: 'Questions' })).toBeVisible();
      await expect(home.getByText('Is there room for two cars?')).toBeVisible();
      await expect(home.getByRole('link', { name: 'Reply' })).toHaveAttribute(
        'href',
        new RegExp(`^mailto:${grace.email}\\?`),
      );
      await expect(home.getByRole('table')).toContainText('Grace Turner');
      await check(page);
      // Marked as answered, as open again after all, and as answered for good.
      const mark = (name: string) => home.getByRole('button', { name, exact: true });
      await mark('Answered').click();
      await expect(mark('Not answered')).toBeFocused();
      await check(page);
      await mark('Not answered').click();
      await expect(mark('Answered')).toBeFocused();
      await mark('Answered').click();
      await expect(mark('Not answered')).toBeVisible();
      const kept = await db.emailDelivery.findMany({ where: { organizationId } });
      expect(kept.map(({ kind, recipient }) => `${kind} ${recipient}`).sort()).toEqual([
        ...[`APPLICATION ${email}`, `LISTING_QUESTION ${email}`],
      ]);

      const section = home.getByRole('heading', { name: 'Listing' }).locator('../..');
      await section.getByRole('button', { name: 'Close' }).click();
      await expect(home.getByRole('heading', { name: 'Listing' })).toHaveCount(0);
      await visitor.goto(href);
      await expect(visitor.getByRole('heading', { level: 1 })).toHaveText(
        'This home is no longer available',
      );
      await expect(visitor.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
      await check(visitor);
      await visitor.goto(`${href}/apply`);
      await expect(visitor).toHaveURL(new RegExp(`${href}$`));
      await theirs.close();
    });

    test('all homes of a landlord have one page', async ({ page, browser }) => {
      const { email, vacant, organizationId } = await office(db);
      await signInTo(page, `/leasing?home=${vacant}`, email, PASSWORD);
      const list = async (no: string) => {
        const home = beside(page, no);
        await home.getByRole('button', { name: 'List', exact: true }).click();
        await home.getByRole('button', { name: 'Publish' }).click();
        await expect(home.getByRole('link', { name: 'View' })).toBeVisible();
      };
      await list('1B');
      const href = (await beside(page, '1B')
        .getByRole('link', { name: 'View' })
        .getAttribute('href'))!;
      const landlord = href.split('/').slice(0, 3).join('/');

      const theirs = await browser.newContext({ viewport: { width, height } });
      const visitor = await theirs.newPage();
      await visitor.goto(landlord);
      await expect(visitor.getByRole('heading', { level: 1 })).toHaveText('Monthly');
      await expect(visitor.getByText('1 home for rent')).toBeVisible();
      await check(visitor);
      await visitor.getByRole('link', { name: /1 Maple St, Unit 1B/ }).click();
      await expect(visitor).toHaveURL(new RegExp(`${href}$`));
      await visitor.getByRole('link', { name: 'All homes' }).click();
      await expect(visitor.getByRole('heading', { level: 1 })).toHaveText('Monthly');

      // Somebody signs for it on paper: from then on there is nothing to see any more.
      const day = (away: number) =>
        new Date(new Date().setUTCHours(0, 0, 0, 0) + away * 86_400_000);
      await db.lease.create({
        data: {
          ...{ organizationId, unitId: vacant, startDate: day(10), endDate: day(375) },
          ...{ monthlyRent: '1900', deposit: '0', lateFee: '75', graceDays: 5 },
          ...{ status: 'ACTIVE', eSignStatus: 'SIGNED_ELSEWHERE' },
        },
      });
      await visitor.reload();
      await expect(
        visitor.getByRole('heading', { name: 'Nothing for rent right now' }),
      ).toBeVisible();
      await check(visitor);
      await visitor.goto('/rent/nobody-goes-by-this');
      await expect(visitor.getByRole('heading', { name: 'Page not found' })).toBeVisible();
      await check(visitor);
      await theirs.close();
    });
  });

test('the pages work before their scripts are there', async ({ page, browser }) => {
  const { email, vacant, organizationId } = await office(db);
  await signInTo(page, `/leasing?home=${vacant}`, email, PASSWORD);
  const home = beside(page, '1B');
  await home.getByRole('button', { name: 'List', exact: true }).click();
  await home.getByLabel('Add photos').setInputFiles([await photo('Hall.jpg', '#b9c8d6')]);
  await expect(home.getByRole('button', { name: 'Hall.jpg, number 1' })).toBeVisible();
  await home.getByRole('button', { name: 'Publish' }).click();
  const href = (await home.getByRole('link', { name: 'View' }).getAttribute('href'))!;

  const slow = await browser.newContext();
  await slow.route(/\/_next\/static\/.*\.js/, (route) => route.abort());
  const visitor = await slow.newPage();
  await visitor.goto(href);
  await visitor.getByRole('link', { name: 'Photo 1 of 1' }).click();
  await expect(visitor).toHaveURL(/-large\.jpg$/);
  await visitor.goto(`${href}/ask`);
  await visitor.getByRole('textbox', { name: 'Name' }).fill('Grace Turner');
  await visitor.getByRole('textbox', { name: 'Email' }).fill('not an address');
  await visitor.getByRole('textbox', { name: 'Question' }).fill('Is there a lift?');
  await visitor.getByRole('button', { name: 'Send' }).click();
  await expect(visitor.getByText('Enter a valid email address.')).toBeVisible();
  await expect(visitor.getByRole('textbox', { name: 'Question' })).toHaveValue('Is there a lift?');
  const address = `slow-${organizationId.slice(-12)}@example.test`;
  await visitor.getByRole('textbox', { name: 'Email' }).fill(address);
  await visitor.getByRole('button', { name: 'Send' }).click();
  await expect(visitor.getByText('Question sent')).toBeVisible();
  await visitor.goto(`${href}/apply`);
  await visitor.getByRole('textbox', { name: 'Name' }).fill('Grace Turner');
  await visitor.getByRole('textbox', { name: 'Email' }).fill(address);
  await visitor.getByRole('button', { name: 'Email me the link' }).click();
  await expect(visitor.getByText('Check your inbox')).toBeVisible();
  await slow.close();
  expect(
    await db.listingQuestion.findFirst({ where: { organizationId }, select: { text: true } }),
  ).toEqual({ text: 'Is there a lift?' });
});
