import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { fits, seen } from '../lease-create/editor';

/** A landlord nobody knows yet opens an account, all the way to their first home. */

const client = new PrismaClient();
test.afterAll(() => client.$disconnect());

const PASSWORD = 'ErinDemo#2026-first';

for (const [device, width] of [
  ['computer', 1280],
  ['phone', 390],
] as const) {
  test.describe(device, () => {
    test.use({ viewport: { width, height: 844 } });

    test('signs up by email and adds a home', async ({ page }) => {
      const email = `erin-${randomUUID()}@example.test`;
      await page.goto('/sign-in');
      await page.getByRole('link', { name: 'Create an account' }).click();
      await expect(page.getByRole('heading', { name: 'Create an account' })).toBeVisible();
      await seen(page);
      await fits(page);
      const next = page.getByRole('button', { name: 'Continue' });
      await next.click();
      await expect(page.getByText('Enter your name.')).toBeVisible();
      await expect(page.getByLabel('Name')).toBeFocused();
      await seen(page);
      await page.getByLabel('Name').fill('Erin Oakes');
      await page.getByLabel('Email address').fill(email);
      await page.getByLabel(/^Company/).fill('Oakes Homes');
      await next.click();
      await expect(page.getByRole('heading', { name: 'Check your inbox' })).toBeVisible();
      await expect(page.getByText(email)).toBeVisible();
      await seen(page);
      await fits(page);

      // The email a sandbox keeps, and the page its button leads to.
      const [mail] = await Promise.all([
        page.waitForEvent('popup'),
        page.getByRole('link', { name: 'View email' }).click(),
      ]);
      await expect(mail.getByRole('heading', { level: 1 })).toHaveText(
        'Finish creating your account',
      );
      await seen(mail);
      await fits(mail);
      const button = mail.frameLocator('iframe').getByRole('link', { name: 'Continue' });
      const link = (await button.getAttribute('href'))!;
      await mail.close();
      await page.goto(link);
      await expect(page.getByRole('heading', { name: 'Welcome, Erin Oakes' })).toBeVisible();
      await seen(page);
      await fits(page);
      expect(await client.user.count({ where: { email } })).toBe(0);
      await page.getByLabel('Choose a password').fill(PASSWORD);
      await page.getByRole('button', { name: 'Create account' }).click();
      await expect(page).toHaveURL(/\/dashboard$/);

      // The first home needs its address and nothing else.
      await page.getByRole('link', { name: 'Add a home' }).click();
      await page.getByLabel('Street address').fill('12 Oak Street');
      await page.getByLabel('City').fill('Austin');
      await page.getByLabel('State').fill('TX');
      await page.getByLabel('ZIP').fill('78704');
      await seen(page);
      await fits(page);
      await page.getByRole('button', { name: 'Save property' }).click();
      await expect(page).toHaveURL(/\/properties\/[^/?]+$/);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('12 Oak Street');
      await seen(page);
      await fits(page);
      const { organization, passwordHash } = await client.user.findFirstOrThrow({
        where: { email },
        select: {
          passwordHash: true,
          organization: { select: { name: true, properties: { select: { name: true } } } },
        },
      });
      expect(organization).toEqual({
        name: 'Oakes Homes',
        properties: [{ name: '12 Oak Street' }],
      });
      expect(passwordHash).not.toContain(PASSWORD);

      // The link opened one account, and that is all it does.
      await page.goto(link);
      await expect(page.getByRole('heading', { name: 'This link no longer works' })).toBeVisible();
      await page.context().clearCookies();
      await page.goto('/sign-up');
      await page.getByLabel('Name').fill('Erin Oakes');
      await page.getByLabel('Email address').fill(email.toUpperCase());
      await page.getByRole('button', { name: 'Continue' }).click();
      const [second] = await Promise.all([
        page.waitForEvent('popup'),
        page.getByRole('link', { name: 'View email' }).click(),
      ]);
      await expect(second.getByRole('heading', { level: 1 })).toHaveText(
        'You already have an account',
      );
      await seen(second);
      await second.close();
    });
  });
}
