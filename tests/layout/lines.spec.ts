import { expect, test, type Page } from '@playwright/test';

const PROPERTY = '/properties/seed-property-maple';
const LEASE = '/leases/seed-lease-maple-11';
const UNIT = 'property=seed-property-maple&unit=seed-unit-maple-11';
const PAGES: Record<string, string[]> = {
  manager: [
    '/dashboard',
    '/properties',
    '/properties?view=list',
    PROPERTY,
    `${PROPERTY}/leases`,
    `${PROPERTY}/payments`,
    `${PROPERTY}/returns`,
    `${PROPERTY}/maintenance`,
    `${PROPERTY}/listing`,
    '/tenants',
    '/tenants/seed-tenant-maple-11',
    '/applications',
    '/leases',
    LEASE,
    `${LEASE}?tab=agreement`,
    `${LEASE}/ledger`,
    '/leases/templates',
    '/payments',
    '/maintenance',
    '/documents',
    '/owners',
    '/money',
    '/money?property=seed-property-maple',
    '/returns',
    '/roi-analysis',
    '/roi-analysis?property=seed-property-maple',
    `/roi-analysis?${UNIT}&whatif=rent&rentChange=160`,
    '/rent-analysis',
    `/rent-analysis?${UNIT}`,
    '/integrations',
    '/notifications',
  ],
  tenant: ['/home', '/lease', '/pay', '/repairs'],
};
const LOGINS: Record<string, [string, string]> = {
  manager: [
    'jordan.mills@rocketrental.example',
    process.env.ROCKETRENTAL_DEMO_MANAGER_PASSWORD ?? 'JordanDemo#2026',
  ],
  tenant: [
    'alex.rivera@email.com',
    process.env.ROCKETRENTAL_DEMO_TENANT_PASSWORD ?? 'AlexDemo#2026',
  ],
};

/** What stands out of line on the page as it is now. */
const misplaced = (page: Page) =>
  page.evaluate(() => {
    const found: string[] = [];
    const width = document.documentElement.clientWidth;
    const across = document.documentElement.scrollWidth;
    if (across > width) found.push(`the page is ${across - width}px too wide`);
    const name = (node: Element) =>
      (node.querySelector('h1, h2, h3, summary, caption')?.textContent ?? node.textContent ?? '')
        .trim()
        .slice(0, 40);
    const seen = (node: Element) => node.checkVisibility() && node.getClientRects().length > 0;
    const cards = [...document.querySelectorAll('main .card')].filter(
      (card) => seen(card) && !card.parentElement?.closest('.card'),
    );
    const gap = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--rr-gap'));
    const boxes = cards.map((card) => ({ card, box: card.getBoundingClientRect() }));
    for (const { card, box } of boxes) {
      const below = boxes
        .filter((other) => other.box.top >= box.bottom - 1)
        .filter((other) => other.box.left < box.right && other.box.right > box.left)
        .sort((a, b) => a.box.top - b.box.top)[0];
      if (!below) continue;
      // Cards closer than one gap touch the next one; anything between them makes it more.
      const space = below.box.top - box.bottom;
      if (space < gap - 1)
        found.push(`“${name(card)}” is ${space.toFixed(1)}px above the next card`);
    }
    const lefts = boxes.map(({ box }) => box.left);
    const rights = boxes.map(({ box }) => box.right);
    for (const { card, box } of boxes) {
      const toLeft = box.left - Math.min(...lefts);
      const toRight = Math.max(...rights) - box.right;
      if (toLeft > 0.6 && toLeft < 12)
        found.push(`“${name(card)}” starts ${toLeft.toFixed(1)}px in`);
      if (toRight > 0.6 && toRight < 12)
        found.push(`“${name(card)}” ends ${toRight.toFixed(1)}px early`);
    }
    for (const table of document.querySelectorAll('main table')) {
      const card = table.closest('.card');
      if (!card || !seen(table)) continue;
      const out = table.getBoundingClientRect().right - card.getBoundingClientRect().right;
      const scroller = table.parentElement!;
      const scrolls = /auto|scroll/.test(getComputedStyle(scroller).overflowX);
      if (out > 0.6 && !scrolls)
        found.push(`the table in “${name(card)}” is ${out.toFixed(1)}px too wide`);
    }
    return found;
  });

for (const [role, paths] of Object.entries(PAGES))
  for (const width of [1280, 820, 390])
    test(`cards and tables of the ${role}'s pages line up at ${width}px`, async ({ page }) => {
      test.setTimeout(150_000);
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/sign-in');
      const [email, password] = LOGINS[role];
      await page.getByLabel('Email address').fill(email);
      await page.getByLabel('Password').fill(password);
      await page.getByRole('button', { name: 'Sign in' }).click();
      await expect(page).toHaveURL(role === 'tenant' ? /\/home$/ : /\/dashboard$/);
      for (const path of paths)
        await test.step(path, async () => {
          await page.goto(path);
          await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
          await expect.poll(() => misplaced(page), { message: path }).toEqual([]);
        });
    });
