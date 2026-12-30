import { expect, test, type Locator, type Page } from '@playwright/test';
import { connect } from '../../src/lib/db/connect';
import { choosePassword, openEmail } from '../auth/by-email';
import { savedMethod } from '../db/landlord';
import { PASSWORD } from '../homes/office';
import { fits, seen, signInTo } from '../lease-create/editor';
import { rented } from '../leases/rented';
import { writeNote } from '../notes/write';
import { days } from '../support/sample-lease';

/** What a manager writes down about tenants, puts right and takes away. */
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
const notThere = (page: Page) => page.getByRole('heading', { name: 'Page not found' });

for (const [width, height] of [
  [1440, 900],
  [390, 844],
])
  test.describe(`tenants by hand at ${width}px`, () => {
    test.use({ viewport: { width, height } });
    test.describe.configure({ timeout: 90_000 });

    test('notes, rent reminders and the login of a tenant', async ({ page, browser }) => {
      const home = await rented(db);
      const { organizationId, tenantId, unitId } = home;
      const own = { organizationId, tenantId };
      const since = new Date();
      const autopay = await db.autopay.create({
        data: {
          ...{ ...own, unitId, upTo: '1850.00', since, agreedAt: since },
          paymentMethodId: await savedMethod(db, own, { type: 'card', last4: '4242' }),
        },
      });
      const alex = await home.signsIn(browser, { width, height });
      await signInTo(page, `/tenants/${tenantId}`, home.email, PASSWORD);
      await page.waitForLoadState('networkidle');

      // What was written down can be worded better, and taken back.
      const history = page.locator('#tenant-history');
      await writeNote(page, 'Has one key\nand no fob');
      await expect(button(page, 'Add note')).toBeFocused();
      await told(page, 'Note added');
      await choose(page, 'More for “Has one key and no fob”', 'Edit');
      const editing = asked(page, 'Edit note');
      await editing.getByLabel('Note').fill('Has two keys\nand no fob');
      await check(page);
      await button(editing, 'Save').click();
      await expect(button(page, 'More for “Has two keys and no fob”')).toBeFocused();
      await told(page, 'Note saved');
      await expect(history).toContainText(/Has two keys\s+and no fob.*Morgan Manager · Edited/);
      await choose(page, 'More for “Has two keys and no fob”', 'Delete');
      await button(asked(page, 'Delete this note?'), 'Delete').click();
      await expect(history).not.toContainText('two keys');
      await expect(page.locator('[data-activity]')).toBeFocused();
      await told(page, 'Note deleted');

      // How they are reminded of rent. Texts only go to who agreed.
      const turns = (name: string) => page.getByRole('switch', { name });
      const [byEmail, byText] = [turns('Rent reminders by email'), turns('Rent reminders by text')];
      await expect(byEmail).toBeChecked();
      await byEmail.click();
      await told(page, 'Rent reminders by email are off');
      await expect(byText).not.toBeChecked();
      await byText.click();
      await check(page);
      await button(asked(page, 'Text Alex about rent?'), 'Alex agreed').click();
      await told(page, 'Rent reminders by text are on');
      await expect(byText).toBeChecked();
      await page.reload();
      await expect(byText).toBeChecked();
      await expect(byEmail).not.toBeChecked();
      expect(await db.tenant.findUniqueOrThrow({ where: { id: tenantId } })).toMatchObject({
        ...{ emailRemindersEnabled: false, smsRemindersEnabled: true },
      });
      await page.waitForLoadState('networkidle');

      // Without their login they are out at once, and autopay is off.
      const login = page.locator('#login');
      await expect(login).toContainText('Active');
      await button(login, 'Turn off login').click();
      const off = asked(page, 'Turn off Alex’s login?');
      await expect(off).toContainText('Autopay stops too.');
      await check(page);
      await button(off, 'Turn off login').click();
      await expect(login).toContainText('No login');
      await expect(login).toBeFocused();
      await told(page, 'Login turned off');
      await alex.goto('/lease');
      await expect(alex).toHaveURL(/\/sign-in/);
      const { email } = await db.tenant.findUniqueOrThrow({ where: { id: tenantId } });
      await alex.getByLabel('Email address').fill(email!);
      await alex.getByLabel('Password', { exact: true }).fill(PASSWORD);
      await button(alex, 'Sign in').click();
      await expect(alex.getByRole('alert').filter({ hasText: /\S/ }).first()).toBeVisible();
      const stopped = await db.autopay.findUniqueOrThrow({ where: { id: autopay.id } });
      expect(stopped).toMatchObject({ stoppedAt: expect.any(Date), stoppedByOffice: true });
      // An email says so, a moment later.
      const news = () => db.emailDelivery.findMany({ where: { organizationId, kind: 'AUTOPAY' } });
      await expect.poll(async () => (await news()).length).toBe(1);
      const [mail] = await news();
      expect(mail.recipient).toBe(email);
      expect(mail.body).toContain('From now on, you pay your rent yourself.');
      expect(mail.body).not.toContain('/pay');

      // An invite can be taken back, too. Only the next one works.
      const invite = async () => {
        await button(login, 'Send invite').click();
        await expect(login).toContainText('Invited');
        const view = login.getByRole('link', { name: 'View email to Alex Rivera' });
        const link = await openEmail(db, view, /^Your login for /, 'Choose a password');
        // There is a minute between two of them.
        await db.emailDelivery.updateMany({
          where: { organizationId, kind: 'ACCOUNT_INVITE' },
          data: { sentAt: new Date(Date.now() - 120_000) },
        });
        return link;
      };
      const first = await invite();
      await button(login, 'Withdraw invite').click();
      await button(asked(page, 'Withdraw Alex’s invite?'), 'Withdraw invite').click();
      await expect(login).toContainText('No login');
      await told(page, 'Invite withdrawn');
      await alex.goto(first);
      await expect(alex.getByRole('heading', { name: 'This link no longer works' })).toBeVisible();
      await choosePassword(alex, await invite(), 'Alex Rivera', 'AlexAgain#2026');
      await expect(alex).toHaveURL(/\/home$/);
      await alex.goto('/lease');
      await expect(alex.getByRole('main')).toContainText('Maple Court 2A');
    });

    test('a tenant added twice, and one added by mistake', async ({ page }) => {
      const home = await rented(db);
      const { organizationId, tenantId } = home;
      const twin = await home.tenant('alex rivera');
      await db.tenant.update({
        where: { id: twin },
        data: {
          phone: '512-555-0188',
          ...{ emergencyContactName: 'Maria Rivera', emergencyContactPhone: '(512) 555-0177' },
          notes: { create: { authorName: 'Morgan Manager', body: 'Prefers calls after 5' } },
        },
      });
      const earlier = await home.lease({
        ...{ unitId: home.vacant, tenantId: twin, status: 'ENDED', term: 'FIXED' },
        ...{ startDate: days.first(-24), endDate: days.last(-13) },
      });
      const pat = await home.tenant('Pat Mistake');
      const list = '/tenants?view=directory&q=pat';
      await signInTo(page, list, home.email, PASSWORD);
      await page
        .getByRole('link', { name: /Pat Mistake/ })
        .first()
        .click();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Pat Mistake');
      await page.waitForLoadState('networkidle');
      await check(page);

      // Nothing is on record about Pat.
      await button(page, 'Delete tenant').click();
      const sure = asked(page, 'Delete Pat Mistake?');
      await expect(sure).toContainText('This can’t be undone.');
      await check(page);
      await button(sure, 'Cancel').click();
      await expect(button(page, 'Delete tenant')).toBeFocused();
      await button(page, 'Delete tenant').click();
      await button(sure, 'Delete tenant').click();
      await expect(page).toHaveURL(list);
      await expect(page.getByRole('link', { name: /Pat Mistake/ })).toHaveCount(0);
      await page.goto(`/tenants/${pat}`);
      await expect(notThere(page)).toBeVisible();

      // A lease is, about Alex.
      await open(page, `/tenants/${tenantId}`);
      await button(page, 'Delete tenant').click();
      const stays = asked(page, 'Alex Rivera can’t be deleted');
      await expect(stays).toContainText('They still have 1 lease, so they stay on record.');
      await check(page);
      await button(stays, 'Close').last().click();
      await expect(stays).toBeHidden();

      // The same person once more goes into the first.
      await open(page, `/tenants/${twin}`);
      await button(page, 'Merge tenant').click();
      const merging = asked(page, 'Merge alex rivera');
      const into = merging.getByLabel('Into');
      await expect(into.locator('optgroup')).toHaveCount(2);
      const alike = into.locator('optgroup[label="Maybe the same person"] option');
      await expect(alike).toHaveText([/^Alex Rivera · Maple Court 2A · alex-/]);
      await button(merging, 'Merge').click();
      await expect(into).toBeFocused();
      await expect(into).toHaveAttribute('aria-invalid', 'true');
      await into.selectOption(tenantId);
      await check(page);
      await button(merging, 'Merge').click();
      await expect(page).toHaveURL(new RegExp(`/tenants/${tenantId}\\?`));
      await told(page, 'Tenants merged.');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Alex Rivera');
      // Everything of theirs is on one page: whom to call, what was written and where they lived.
      await expect(page.locator('#contact')).toContainText('Maria Rivera');
      const history = page.locator('#tenant-history');
      const more = history.getByRole('button', { name: /^Show all/ });
      if (await more.count()) await more.click();
      await expect(history).toContainText('Merged with alex rivera · 512-555-0188');
      await expect(history).toContainText('Prefers calls after 5');
      await expect(history).toContainText('Maple Court · Unit 1B');
      await check(page);
      expect(
        await db.leaseTenant.findMany({
          where: { organizationId, tenantId },
          select: { leaseId: true },
          orderBy: { lease: { startDate: 'asc' } },
        }),
      ).toEqual([{ leaseId: earlier.id }, { leaseId: home.id }]);
      await page.goto(`/tenants/${twin}`);
      await expect(notThere(page)).toBeVisible();
    });
  });
