import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

export const managerEmail = 'jordan.mills@rocketrental.example';
export const managerPassword = process.env.ROCKETRENTAL_DEMO_MANAGER_PASSWORD ?? 'JordanDemo#2026';
export const tenantEmail = 'alex.rivera@email.com';
export const tenantPassword = process.env.ROCKETRENTAL_DEMO_TENANT_PASSWORD ?? 'AlexDemo#2026';

/** Signs in and leaves on the page asked for. */
export async function signInTo(
  page: Page,
  path: string,
  email = managerEmail,
  password = managerPassword,
) {
  await page.goto(`/sign-in?next=${encodeURIComponent(path)}`);
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/);
}

/** The lease being written, with what it says about this home beside it. */
export const editor = (page: Page) => page.getByRole('region', { name: 'Create lease' });
export const terms = (page: Page) => page.getByRole('complementary', { name: 'Terms' });
/** Every clause, rule and disclosure on the page being written. */
export const clause = (page: Page, title: string) =>
  page.locator('section[data-clause]').filter({ has: page.locator(`input[value="${title}"]`) });

/** Nothing works until the page has loaded its script. */
export async function ready(page: Page) {
  await expect(editor(page)).not.toHaveAttribute('inert', '');
}

export async function openLease(page: Page, query: string) {
  await page.goto(`/leases/new?${query}`);
  await ready(page);
}

/** Opens one of the lines beside the lease that stay closed until they are needed. */
export async function unfold(page: Page, name: string) {
  // Each starts with its name; what it says after that can hold the name of another.
  const line = terms(page)
    .locator('summary')
    .filter({ hasText: new RegExp(`^${name}`) });
  await line.click();
  await expect(line.locator('..')).toHaveAttribute('open', '');
}

/** Everything typed has reached the server. */
export async function saved(page: Page) {
  await expect(editor(page).getByRole('status').first()).toHaveText('Saved');
}

export async function addTenant(page: Page, name: string) {
  const search = page.getByRole('searchbox', { name: 'Search tenants by name or email' });
  await search.fill(name);
  await search.press('Enter');
  await expect(page.getByRole('list', { name: 'Selected tenants' })).toContainText(name);
}

/** Signs the lease that is open. */
export async function sign(page: Page, name: string) {
  await page.getByRole('textbox', { name: 'Full name' }).fill(name);
  await page.getByLabel('Phone').fill('512-555-0142');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Sign lease', exact: true }).click();
  await expect(page.getByText('You signed this lease.')).toBeVisible();
}

/** Nothing on the page as it stands breaks the accessibility rules. */
export async function seen(page: Page) {
  // The title arrives after the page itself, and the page after its outline.
  await expect(page).toHaveTitle(/\S/);
  await expect(page.locator('[role="status"][aria-busy="true"]')).toHaveCount(0);
  // A button that was just turned on is still changing color.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
        .map((animation) => animation.finished.catch(() => null)),
    ),
  );
  const { violations } = await new AxeBuilder({ page })
    // A kept email is in a frame that runs no scripts: this would wait for an answer from it.
    .exclude('iframe[sandbox]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)])).toEqual([]);
}

/** No sideways scrolling at this width. */
export async function fits(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
}
