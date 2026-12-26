import { expect, type Browser, type Locator, type Page } from '@playwright/test';
import type { PrismaClient } from '@prisma/client';
import { fits, seen } from '../lease-create/editor';

/** People who come in from an email. In a sandbox nothing leaves, and every email can be opened. */

export const desktop = { width: 1280, height: 900 };
export const phone = { width: 390, height: 844 };

/** Somebody else, on a device of their own. */
export const device = async (browser: Browser, viewport = desktop) =>
  (await browser.newContext({ viewport })).newPage();

/** Opens a kept email from the page that lists it, and says where its button leads. */
export async function openEmail(
  client: PrismaClient,
  view: Locator,
  subject: string | RegExp,
  button: string,
) {
  const [mail] = await Promise.all([view.page().waitForEvent('popup'), view.click()]);
  await expect(mail.getByRole('heading', { level: 1 })).toHaveText(subject);
  const link = mail.frameLocator('iframe').getByRole('link', { name: button });
  await expect(link).toBeVisible();
  const href = (await link.getAttribute('href'))!;
  await mail.setViewportSize(phone);
  await seen(mail);
  await fits(mail);
  // The email itself, as a phone shows it.
  const id = new URL(mail.url()).pathname.split('/').at(-1);
  const { html } = await client.emailDelivery.findUniqueOrThrow({ where: { id } });
  await mail.setContent(html!);
  await seen(mail);
  await fits(mail);
  await mail.close();
  return href;
}

export async function choosePassword(page: Page, link: string, name: string, password: string) {
  await page.goto(link);
  await expect(page.getByRole('heading', { name: `Welcome, ${name}` })).toBeVisible();
  await seen(page);
  await fits(page);
  const field = page.getByLabel('Choose a password');
  await field.fill('short');
  await page.getByRole('button', { name: /^Continue/ }).click();
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await field.fill(password);
  await page.getByRole('button', { name: /^Continue/ }).click();
  await expect(page).not.toHaveURL(/\/welcome\//);
}
