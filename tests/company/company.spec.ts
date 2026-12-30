import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import sharp from 'sharp';
import { connect } from '../../src/lib/db/connect';
import { choosePassword, desktop, device, openEmail, phone } from '../auth/by-email';
import { office, PASSWORD } from '../homes/office';
import { fits, seen, signInTo } from '../lease-create/editor';

/** A company says who it is, and whoever rents from it sees that. */
const db = connect();
test.afterAll(() => db.$disconnect());

const picture = async (width: number, height: number, background: string) => ({
  name: 'Logo.png',
  mimeType: 'image/png',
  buffer: await sharp({ create: { width, height, channels: 3, background } })
    .png()
    .toBuffer(),
});
/** The picture is really there, as wide as it was sent. */
const wide = (image: Locator, width: number) =>
  expect
    .poll(() => image.evaluate((one: HTMLImageElement) => one.complete && one.naturalWidth))
    .toBe(width);
/** As a person sees it on a phone and on a computer, and as an accessibility check does. */
async function check(page: Page) {
  for (const size of [phone, desktop]) {
    await page.setViewportSize(size);
    await seen(page);
    await fits(page);
  }
}

test('a company says who it is, and its tenants see it from the first email on', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const { email, paid } = await office(db);
  const { tenant } = await db.leaseTenant.findFirstOrThrow({
    where: { leaseId: paid.id },
    include: { tenant: true },
  });
  const alex = { name: tenant.name, email: `alex-${randomUUID()}@example.test` };
  await db.tenant.update({ where: { id: tenant.id }, data: { email: alex.email } });

  await signInTo(page, '/dashboard', email, PASSWORD);
  await page.getByRole('button', { name: /^Account menu/ }).click();
  await page.getByRole('link', { name: 'Company', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Company', level: 1 })).toBeVisible();
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const paper = page.getByLabel('Letterhead');
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await expect(field('Name')).toHaveValue('Monthly');
  await expect(paper).toHaveText('Monthly');
  await check(page);

  // What is wrong is said where it is, and nothing is kept.
  await field('Logo').setInputFiles(await picture(300, 100, '#ffffff'));
  await expect(page.getByText('This logo can’t be seen on white.')).toBeVisible();
  await field('Phone').fill('12');
  await save.click();
  await expect(page.getByText('Enter a valid phone number.')).toBeVisible();
  await expect(field('Phone')).toBeFocused();
  await check(page);

  // The paper shows it before it is saved.
  await field('Logo').setInputFiles(await picture(600, 120, '#225544'));
  await wide(paper.locator('img'), 600);
  await field('Name').fill('Harbor Homes LLC');
  await field('Address').fill('9 Cedar Row\nAustin, TX 78702');
  await field('Phone').fill('(512) 555-0188');
  await field('Email').fill('office@harbor.example');
  const all =
    /^\s*Harbor Homes LLC\s*9 Cedar Row\s*Austin, TX 78702\s*\(512\) 555-0188\s*office@harbor\.example\s*$/;
  await expect(paper).toHaveText(all);
  await save.click();
  await expect(page.getByText('Company saved')).toBeVisible();
  await page.reload();
  await expect(field('Address')).toHaveValue('9 Cedar Row\nAustin, TX 78702');
  await expect(paper).toHaveText(all);
  await wide(paper.locator('img'), 600);
  await check(page);

  // The invitation has it, and so has the page that it leads to.
  const invited = await page.context().newPage();
  await invited.goto(`/tenants/${tenant.id}`);
  const login = invited.locator('#login');
  await login.getByRole('button', { name: 'Send invite' }).click();
  const view = login.getByRole('link', { name: `View email to ${alex.name}` });
  await expect(view).toBeVisible();
  const mail = await page.context().newPage();
  await mail.goto((await view.getAttribute('href'))!);
  const sent = mail.frameLocator('iframe');
  await wide(sent.getByRole('img', { name: 'Harbor Homes LLC' }), 600);
  await expect(sent.locator('body')).toContainText(
    '9 Cedar Row, Austin, TX 78702(512) 555-0188 · office@harbor.example',
  );
  const link = await openEmail(db, view, /^Your login for /, 'Choose a password');
  const theirs = await device(browser, phone);
  await theirs.goto(link);
  await wide(theirs.getByRole('img', { name: 'Harbor Homes LLC' }), 600);
  await choosePassword(theirs, link, alex.name, 'AlexOwn#2026');

  // At home they see where it is and how to reach it.
  await expect(theirs).toHaveURL(/\/home$/);
  const theirCompany = theirs.getByRole('region', { name: 'Harbor Homes LLC' });
  await expect(theirCompany).toContainText('9 Cedar Row, Austin, TX 78702');
  await wide(theirCompany.locator('img'), 600);
  await expect(theirs.getByRole('link', { name: 'Call Harbor Homes LLC' })).toHaveAttribute(
    'href',
    'tel:5125550188',
  );
  await expect(theirCompany.getByRole('link', { name: 'office@harbor.example' })).toHaveAttribute(
    'href',
    'mailto:office@harbor.example',
  );
  await check(theirs);

  // Another logo takes the place of the first one everywhere, and then there is none.
  const { href } = await paper.locator('img').evaluate((one: HTMLImageElement) => ({
    href: one.getAttribute('src')!.split('?')[0],
  }));
  await field('Logo').setInputFiles(await picture(200, 200, '#884422'));
  await save.click();
  await expect(page.getByText('Company saved')).toBeVisible();
  await theirs.reload();
  await wide(theirCompany.locator('img'), 200);
  await expect(paper.locator('img')).toHaveAttribute('src', new RegExp(`^${href}\\?v=`));
  expect((await theirs.request.get(href)).status()).toBe(200);
  await page.getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByText('Add logo')).toBeVisible();
  await expect(field('Logo')).toBeFocused();
  await field('Phone').fill('');
  await check(page);
  const kept = page.waitForResponse('**/api/company');
  await save.click();
  expect((await kept).status()).toBe(200);
  await theirs.reload();
  await expect(theirCompany).toContainText('9 Cedar Row');
  await expect(theirCompany.locator('img')).toHaveCount(0);
  expect((await theirs.request.get(href)).status()).toBe(404);
  // Whoever looks after the homes has no number of their own, so there is none to call.
  await expect(theirs.getByRole('link', { name: /^Call/ })).toHaveCount(0);
  await theirs.context().close();
});
