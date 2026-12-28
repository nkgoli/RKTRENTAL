import { expect, test, type Locator, type Page } from '@playwright/test';
import { connect } from '../../src/lib/db/connect';
import { office, PASSWORD } from '../homes/office';
import { fits, seen, signInTo } from '../lease-create/editor';

/** What a landlord enters, puts right and takes back about whoever wants a home. */
const db = connect();
test.afterAll(() => db.$disconnect());

/** As a person sees it, and as an accessibility check does. */
async function check(page: Page) {
  await seen(page);
  await fits(page);
}
/** The app says that it is done, and is told that this was read. */
async function told(page: Page, words: string) {
  const dismiss = page.getByRole('button', { name: 'Dismiss' });
  const toast = page.getByRole('status').filter({ hasText: words, has: dismiss });
  await expect(toast).toBeVisible();
  // It came with a page of its own, which has to react first.
  await page.waitForLoadState('networkidle');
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

for (const [width, height] of [
  [1440, 900],
  [390, 844],
])
  test.describe(`applications by hand at ${width}px`, () => {
    test.use({ viewport: { width, height } });
    test.describe.configure({ timeout: 90_000 });
    test.use({ actionTimeout: 10_000 });

    test('one from paper, from the first word to the last', async ({ page }) => {
      const home = await office(db);
      const { organizationId, propertyId } = home;
      await signInTo(page, '/applications', home.email, PASSWORD);
      await page.waitForLoadState('networkidle');
      await page.getByRole('link', { name: 'Add application' }).click();
      const adding = asked(page, 'Add application');
      await button(adding, 'Add application').click();
      await expect(adding.getByLabel('Full name')).toBeFocused();
      await expect(adding).toContainText('Choose a home.');
      await check(page);
      await adding.getByLabel('Full name').fill('Rosa Lind');
      await adding.getByLabel(/^Phone/).fill('(512) 555-0177');
      await adding.getByLabel('Home').selectOption({ label: 'Maple Court 1B' });
      await adding.getByLabel(/^Monthly income/).fill('5,200.50');
      await adding.getByLabel(/^Note/).fill('Has a small dog\nWorks nights');
      await button(adding, 'Add application').click();
      await told(page, 'Application added.');
      const rosa = page.locator('#selected-applicant');
      await expect(rosa.getByRole('heading', { name: 'Rosa Lind' })).toBeVisible();
      await expect(rosa).toContainText('(512) 555-0177');
      await expect(rosa).toContainText(/Has a small dog\s+Works nights/);
      await expect(rosa).toContainText('No email address.');
      await expect(button(rosa, 'Run screening')).toBeDisabled();
      await check(page);

      // What a report from elsewhere says, put right after a second look.
      await button(rosa, 'Add report').click();
      const adds = asked(page, 'Report on Rosa Lind');
      await adds.getByLabel('Credit score').fill('688');
      await adds.getByRole('checkbox').check();
      await check(page);
      await button(adds, 'Save report').click();
      await told(page, 'Report saved.');
      await button(rosa, 'Edit report').click();
      const edits = asked(page, 'Edit report');
      await expect(edits.getByLabel('Credit score')).toHaveValue('688');
      await edits.getByLabel('Credit score').fill('710');
      await button(edits, 'Save').click();
      await told(page, 'Report saved.');
      await expect(rosa).toContainText('710');

      // Another home, and an address they wrote down later.
      const menu = 'More about Rosa Lind';
      await choose(page, menu, 'Edit application');
      const editing = asked(page, 'Edit application');
      await editing.getByLabel(/^Email/).fill('rosa.lind@example.test');
      await editing.getByLabel('Home').selectOption({ label: 'Maple Court 2B' });
      await check(page);
      await button(editing, 'Save').click();
      await told(page, 'Application saved.');
      await expect(rosa).toContainText('rosa.lind@example.test');
      await expect(rosa).toContainText('Unit 2B');

      // Every decision can be taken back.
      await button(rosa, 'Approve').click();
      await told(page, 'Applicant approved.');
      await choose(page, menu, 'Undo approval');
      const undo = asked(page, 'Undo the approval of Rosa Lind?');
      await expect(undo).toContainText('They get no email.');
      await button(undo, 'Undo approval').click();
      await told(page, 'Approval undone.');
      await button(rosa, 'Decline').click();
      const decline = asked(page, 'Decline Rosa Lind');
      await button(decline, 'Already rented').click();
      // The report was got outside the app, so the letter names who made it.
      await decline.getByRole('checkbox', { name: /^Report by/ }).uncheck();
      await decline.getByRole('checkbox', { name: /email/i }).uncheck();
      await button(decline, 'Decline').click();
      await told(page, 'Declined');
      await expect(rosa.getByRole('heading', { name: /^Declined / })).toBeVisible();
      await choose(page, menu, 'Reopen');
      await button(asked(page, 'Reopen Rosa Lind’s application?'), 'Reopen').click();
      await told(page, 'Application reopened.');
      await expect(button(rosa, 'Approve')).toBeEnabled();
      await choose(page, menu, 'Mark as withdrawn');
      const withdraw = asked(page, 'Mark Rosa Lind as withdrawn?');
      await check(page);
      await button(withdraw, 'Mark as withdrawn').click();
      await told(page, 'Application withdrawn.');
      await expect(rosa.getByRole('heading', { name: /^Withdrawn / })).toBeVisible();
      await expect(button(rosa, 'Approve')).toHaveCount(0);
      await check(page);
      const row = () => db.application.findFirst({ where: { organizationId } });
      expect(await row()).toMatchObject({ status: 'WITHDRAWN', applicantName: 'Rosa Lind' });

      // It was a mistake altogether.
      await choose(page, menu, 'Delete application');
      const deleting = asked(page, 'Delete Rosa Lind’s application?');
      await expect(deleting).toContainText(
        'This also deletes 1 screening report. It can’t be undone.',
      );
      await check(page);
      await button(deleting, 'Delete application').click();
      await told(page, 'Application deleted.');
      await expect(page.getByRole('main')).not.toContainText('Rosa Lind');
      expect(await row()).toBeNull();
      // Nobody was written to.
      expect(await db.emailDelivery.count({ where: { organizationId, kind: 'DECLINE' } })).toBe(0);

      // Where the page is about one home, it is for that one.
      await page.goto(`/applications?propertyId=${propertyId}&unitId=${home.vacant}`);
      await page.waitForLoadState('networkidle');
      await page.getByRole('link', { name: 'Add application' }).click();
      await expect(adding.getByLabel('Home')).toHaveValue(home.vacant);
      await button(adding, 'Cancel').click();
      await expect(adding).toBeHidden();
    });

    test('one entered beside the home, and declined without an address', async ({ page }) => {
      const home = await office(db);
      const { organizationId, vacant } = home;
      await signInTo(page, `/leasing?home=${vacant}`, home.email, PASSWORD);
      await page.waitForLoadState('networkidle');
      const panel = page.getByRole('complementary', { name: 'Maple Court 1B' });
      await panel.getByLabel('More about Maple Court 1B').click();
      await button(panel, 'Add application').click();
      await panel.getByLabel('Full name').fill('Ivo Novak');
      await panel.getByLabel(/^Monthly income/).fill('4000');
      await check(page);
      await button(panel, 'Add application').and(page.locator('[type="submit"]')).click();
      const added = page.getByRole('status').filter({ hasText: 'Application added' });
      await expect(added).toBeVisible();
      await expect(panel).toContainText('Ivo Novak');
      await check(page);
      await added.getByRole('link', { name: 'View' }).click();
      const ivo = page.locator('#selected-applicant');
      await expect(ivo.getByRole('heading', { name: 'Ivo Novak' })).toBeVisible();
      await page.waitForLoadState('networkidle');

      // The letter can only be handed to them.
      await button(ivo, 'Decline').click();
      const decline = asked(page, 'Decline Ivo Novak');
      await expect(decline).toContainText('No email address.');
      await button(decline, 'Already rented').click();
      await check(page);
      await button(decline, 'Decline').click();
      await told(page, 'Declined');
      await button(ivo, 'Letter').click();
      const letter = asked(page, 'Letter to Ivo Novak');
      await expect(button(letter, 'Copy')).toBeVisible();
      await expect(button(letter, 'Email')).toHaveCount(0);
      await page.keyboard.press('Escape');

      // Once they have an address, it can be emailed. From then on it stays on record.
      await choose(page, 'More about Ivo Novak', 'Edit application');
      const editing = asked(page, 'Edit application');
      await editing.getByLabel(/^Email/).fill('ivo@example.test');
      await button(editing, 'Save').click();
      await told(page, 'Application saved.');
      await button(ivo, 'Letter').click();
      await button(letter, 'Email').click();
      // Only once: then there is nothing left but to copy it.
      await expect(letter.locator('.dialog-foot button')).toHaveText(['Copy']);
      expect(await db.emailDelivery.count({ where: { organizationId, kind: 'DECLINE' } })).toBe(1);
      await page.keyboard.press('Escape');
      await expect(letter).toBeHidden();
      await told(page, 'Letter recorded, not sent');
      await choose(page, 'More about Ivo Novak', 'Delete application');
      const stays = asked(page, 'Ivo Novak’s application can’t be deleted');
      await expect(stays).toContainText('They were emailed that they were declined');
      await check(page);
      await button(stays, 'Close').last().click();
      await choose(page, 'More about Ivo Novak', 'Reopen');
      await expect(asked(page, 'Reopen Ivo Novak’s application?')).toContainText(
        'They were emailed that they were declined. Let them know.',
      );
    });

    test('an invitation to the wrong address, put right and taken back', async ({
      page,
      browser,
    }) => {
      const home = await office(db);
      const { organizationId, propertyId, vacant } = home;
      const scope = `propertyId=${propertyId}&unitId=${vacant}`;
      await signInTo(page, `/applications/send?${scope}`, home.email, PASSWORD);
      await page.waitForLoadState('networkidle');
      const typing = (name: string) => page.getByRole('textbox', { name });
      await typing('Full name').fill('Iris Novak');
      await typing('Email').fill('irsi@example.test');
      await button(page, 'Send invitation').click();
      await expect(page).toHaveURL(/\/applications\/invitations\/[^/]+$/);
      await page.waitForLoadState('networkidle');
      // It is called by how far they are.
      const status = page.locator('[aria-labelledby="invitation-status-title"]');
      await expect(status.getByRole('heading', { name: 'Awaiting applicant' })).toBeVisible();
      const link = async () =>
        new URL(await status.getByLabel('Private application link').inputValue()).pathname;
      await expect(status).toContainText('Kept, not sent');
      await expect(button(status, 'Send again')).toBeEnabled();
      await check(page);

      // Somebody who has the link needs no sign-in for it.
      const theirs = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const phone = await theirs.newPage();
      const shows = async (path: string, title: string) => {
        await phone.goto(path);
        await expect(phone.getByRole('heading', { name: title })).toBeVisible();
      };
      const first = await link();
      await shows(first, 'Rental application');
      await phone.waitForLoadState('networkidle');
      await phone.getByRole('textbox', { name: 'Phone' }).fill('(512) 555-0199');
      await button(phone, 'Save draft').click();
      await expect(phone.getByText('Draft saved. This link opens it again.')).toBeVisible();

      // Another home: what they filled in stays, but the old link is about the old home.
      const menu = 'More about Iris Novak';
      const editing = asked(page, 'Edit invitation');
      await page.reload();
      await page.waitForLoadState('networkidle');
      await expect(status.getByRole('heading', { name: 'Draft saved' })).toBeVisible();
      await choose(page, menu, 'Edit invitation');
      await editing.getByLabel('Home').selectOption({ label: 'Maple Court 2B' });
      await expect(editing).not.toContainText('is deleted');
      await button(editing, 'Save').click();
      await told(page, 'Saved. Send them the new link.');
      await expect(
        page.getByText('Apply for Maple Court · Unit 2B', { exact: true }),
      ).toBeVisible();
      await expect(status).toContainText('Not sent yet');
      await shows(first, 'This invitation is unavailable');
      const second = await link();
      expect(second).not.toBe(first);
      await shows(second, 'Rental application');
      await expect(phone.getByRole('textbox', { name: 'Phone' })).toHaveValue('(512) 555-0199');

      // Another address: nobody else reads what was filled in.
      await choose(page, menu, 'Edit invitation');
      await editing.getByLabel('Email').fill('iris');
      await button(editing, 'Save').click();
      await expect(editing).toContainText('Enter a valid email address.');
      await expect(editing.getByLabel('Email')).toBeFocused();
      await check(page);
      await editing.getByLabel('Email').fill('iris@example.test');
      await expect(editing).toContainText('What they have filled in is deleted.');
      await button(editing, 'Save').click();
      await told(page, 'Saved. Send them the new link.');
      await shows(second, 'This invitation is unavailable');
      const third = await link();
      await shows(third, 'Rental application');
      await expect(phone.getByRole('textbox', { name: 'Phone' })).toHaveValue('');
      await expect(phone.getByRole('textbox', { name: 'Email' })).toHaveValue('iris@example.test');
      await button(status, 'Send email').click();
      await expect(button(status, 'Send again')).toBeVisible();
      await status.getByText('Emails', { exact: true }).click();
      await expect(status.getByRole('listitem')).toHaveText([/^Kept, not sent/, /Old link$/]);
      await check(page);

      // Taken back altogether.
      await page.waitForLoadState('networkidle');
      await choose(page, menu, 'Withdraw invitation');
      const withdraw = asked(page, 'Withdraw Iris Novak’s invitation?');
      await expect(withdraw).toContainText('Their link stops working.');
      await expect(withdraw).not.toContainText('deleted');
      await check(page);
      await button(withdraw, 'Withdraw invitation').click();
      await told(page, 'Invitation withdrawn.');
      await expect(page).toHaveURL(/\/applications\?propertyId=[^&]+&unitId=[^&]+$/);
      await expect(page.getByRole('main')).not.toContainText('Iris Novak');
      await shows(third, 'This invitation is unavailable');
      await theirs.close();
      const count = () => db.applicationInvitation.count({ where: { organizationId } });
      expect(await count()).toBe(0);
    });
  });
