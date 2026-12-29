import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { connect } from '../../src/lib/db/connect';
import { office, PASSWORD } from '../homes/office';
import { fits, seen, signInTo } from '../lease-create/editor';
import { desktop, device, phone } from './by-email';

/** Somebody changes what they sign in with. If it was somebody else, they get it back. */

const db = connect();
test.afterAll(() => db.$disconnect());
test.use({ actionTimeout: 10_000 });

const NEW = 'MorganDemo#2027';
const address = (name: string) => `${name}-${randomUUID()}@example.test`;
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true });
/** As a person sees it, and as an accessibility check does. */
async function check(page: Page) {
  for (const size of [phone, desktop]) {
    await page.setViewportSize(size);
    await seen(page);
    await fits(page);
  }
}
async function told(page: Page, text: string) {
  const toast = page.getByRole('status').filter({ hasText: text });
  await toast.getByRole('button', { name: 'Dismiss' }).click();
  await expect(toast).toHaveCount(0);
}
/** Whether a device still gets in, once it asks for a page. */
async function signedIn(page: Page, still: boolean) {
  await page.goto('/properties');
  await expect(page).toHaveURL(still ? /\/properties$/ : /\/sign-in/);
}
async function refused(page: Page, email: string, password: string) {
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.locator('form').getByRole('alert')).toBeVisible();
}
/** The new email, the password they have, and the code that was sent. */
async function changeEmail(page: Page, email: string, password: string) {
  const box = dialog(page, 'Change email');
  await box.getByLabel('New email').fill(email);
  await box.getByLabel('Your password').fill(password);
  await box.getByRole('button', { name: 'Continue' }).click();
  await expect(box.getByLabel('Code')).toBeFocused();
  const hint = box.getByText(`Sandbox: not sent to ${email}.`);
  return { box, code: /The code is (\d{6})\./.exec((await hint.textContent())!)![1] };
}

test('somebody on the team changes their password and their email', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { email } = await office(db);
  const other = await device(browser, phone);
  await signInTo(other, '/dashboard', email, PASSWORD);
  await signInTo(page, '/team', email, PASSWORD);

  // Their own row of the team leads to it, and so does the account menu.
  const edit = page.getByRole('link', { name: 'Edit Morgan Manager' });
  await edit.click();
  const details = dialog(page, 'Your details');
  await expect(details.getByText(email)).toBeVisible();
  await check(page);
  await details.getByRole('button', { name: 'Cancel' }).click();
  await expect(edit).toBeFocused();
  await expect(page).toHaveURL(/\/team$/);
  await page.getByRole('button', { name: /^Account menu/ }).click();
  await page.getByRole('button', { name: /^Your details/ }).click();

  await details.getByRole('button', { name: 'Change password' }).click();
  const secret = dialog(page, 'Change password');
  await check(page);
  const current = secret.getByLabel('Current password');
  const chosen = secret.getByLabel('New password');
  const save = secret.getByRole('button', { name: 'Change password' });
  await current.fill('not my password');
  await chosen.fill(NEW);
  await save.click();
  await expect(secret.getByText('That isn’t your password.')).toBeVisible();
  await expect(current).toBeFocused();
  await check(page);
  await current.fill(PASSWORD);
  await save.click();
  await expect(secret).toBeHidden();
  await expect(details).toBeHidden();
  await told(page, 'Password changed. Other devices are signed out.');
  await signedIn(page, true);
  await signedIn(other, false);
  await refused(other, email, PASSWORD);
  await signInTo(other, '/dashboard', email, NEW);

  // On a phone, this time.
  await page.setViewportSize(phone);
  await page.goto('/team#your-details');
  await details.getByRole('button', { name: 'Change email' }).click();
  await check(page);
  await page.setViewportSize(phone);
  const next = address('morgan.manager');
  const { box, code } = await changeEmail(page, next, NEW);
  await check(page);
  const typed = box.getByLabel('Code');
  await typed.fill(code === '123456' ? '654321' : '123456');
  await box.getByRole('button', { name: 'Change email' }).click();
  await expect(box.getByText('That isn’t the code.')).toBeVisible();
  await typed.fill(`${code.slice(0, 3)} ${code.slice(3)}`);
  await box.getByRole('button', { name: 'Change email' }).click();
  await expect(details).toBeHidden();
  await told(page, 'Email changed. Other devices are signed out.');
  await signedIn(page, true);
  await signedIn(other, false);
  await refused(other, email, NEW);
  await signInTo(other, '/dashboard', next, NEW);
  await other.context().close();
});

test('the email somebody had takes their login back', async ({ page, browser }) => {
  const { email, organizationId } = await office(db);
  // It isn't Morgan who knows Morgan's password.
  const thief = await device(browser);
  const theirs = address('thief');
  await signInTo(thief, '/dashboard#your-details', email, PASSWORD);
  await dialog(thief, 'Your details').getByRole('button', { name: 'Change email' }).click();
  const { box, code } = await changeEmail(thief, theirs, PASSWORD);
  await box.getByLabel('Code').fill(code);
  await box.getByRole('button', { name: 'Change email' }).click();
  await told(thief, 'Email changed. Other devices are signed out.');
  await refused(page, email, PASSWORD);

  // Every email about a login stays out of the lists that others see, so it is read where it is kept.
  const mailTo = (recipient: string) =>
    db.emailDelivery.findFirst({
      where: { organizationId, recipient, kind: 'LOGIN_CHANGED' },
      orderBy: { sentAt: 'desc' },
    });
  await expect.poll(async () => (await mailTo(email))?.subject).toBe('Your email was changed');
  const { body, html } = (await mailTo(email))!;
  const mail = await device(browser, phone);
  await mail.setContent(html!);
  await seen(mail);
  await fits(mail);
  const button = mail.getByRole('link', { name: 'Take back my email' });
  const link = (await button.getAttribute('href'))!;
  expect(body).toContain(link);
  await mail.context().close();

  await page.goto(link);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Take back your email');
  await expect(page.getByText(`You sign in with ${email} again`)).toBeVisible();
  await check(page);
  await page.getByLabel('New password', { exact: true }).fill(NEW);
  await page.getByLabel('Confirm new password').fill(NEW);
  await page.getByRole('button', { name: 'Take back email' }).click();
  await expect(page).toHaveURL(/\/sign-in\?reset=1$/);
  await signedIn(thief, false);
  await refused(thief, theirs, PASSWORD);
  await expect
    .poll(async () => (await mailTo(theirs))?.body)
    .toContain(`with ${email} from now on`);
  expect((await mailTo(theirs))!.body).not.toContain('/recover');
  await signInTo(page, '/dashboard', email, NEW);

  // It works once.
  await thief.goto(link);
  await expect(thief.getByRole('heading', { level: 1 })).toHaveText('Link expired');
  await thief.context().close();
});
