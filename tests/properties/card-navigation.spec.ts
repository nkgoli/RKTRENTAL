import { expect, test, type Page, type Request } from '@playwright/test';
import { connect } from '../../src/lib/db/connect';
import { formatAddress } from '../../src/lib/properties/format';
import { signInTo } from '../lease-create/editor';

// Every building must open its own page, and every section of it must open when it is asked for.
// They used to stay on the page before in production builds: the detail segment suspended inside the
// already-visible manager loading boundary, and React dropped a ping that arrived mid-render.
// `next dev` does not reproduce it, so run this against a production server too:
//   PLAYWRIGHT_BASE_URL=http://127.0.0.1:3000 npx playwright test --project=properties card-navigation

// They open every property several times, which takes a while on a slow machine.
test.setTimeout(90_000);

const db = connect();
test.afterAll(() => db.$disconnect());

type Place = { href: string; name: string; address: string };

/** Every building there is, with where its name leads to. */
async function buildings(): Promise<Place[]> {
  const properties = await db.property.findMany({
    where: { organizationId: 'seed-rocket-rental', archivedAt: null },
    orderBy: { name: 'asc' },
  });
  expect(properties.length).toBeGreaterThanOrEqual(4);
  return properties.map((property) => ({
    href: `/properties/${property.id}`,
    name: property.name,
    address: formatAddress(property),
  }));
}

const nameOf = (page: Page, { name }: Place) => page.getByRole('link', { name, exact: true });

async function expectWorkspace(page: Page, place: Place) {
  await expect(page).toHaveURL(new RegExp(`${place.href}$`), { timeout: 10_000 });
  await expect(page.getByRole('heading', { level: 1, name: place.name })).toBeVisible();
  await expect(page.getByText(place.address, { exact: true }).first()).toBeVisible();
  // The body streams in behind the property's loading boundary; it must finish.
  await expect(page.getByLabel('Loading page')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByText(/^Units$|Lease timeline/).first()).toBeVisible();
}

const tabs = (page: Page) => page.getByRole('navigation', { name: 'Workspace sections' });

/** Holds back everything the app asks for about a page until it may arrive. */
async function holdBack(page: Page, path: string) {
  let letGo = () => {};
  const held = new Promise<void>((resolve) => (letGo = resolve));
  const loads = (request: Request) =>
    new URL(request.url()).pathname === path && 'rsc' in request.headers();
  await page.route('**/*', async (route, request) => {
    if (loads(request)) await held;
    await route.fallback();
  });
  return async function arrive() {
    // Some versions of Chrome report an answer as aborted although it arrived in full.
    const arrived = Promise.race([
      page.waitForEvent('requestfinished', loads),
      page.waitForEvent('requestfailed', loads),
    ]);
    letGo();
    await arrived;
  };
}

for (const { width, phone } of [
  { width: 1280, phone: false },
  { width: 390, phone: true },
])
  test.describe(`buildings at ${width}px`, () => {
    test.use({ viewport: { width, height: 844 }, hasTouch: phone, isMobile: phone });

    test('each opens its own page, and Back returns to all of them', async ({ page }) => {
      const places = await buildings();
      await signInTo(page, '/properties');
      for (const place of places) {
        const link = nameOf(page, place);
        await (phone ? link.tap() : link.click());
        await expectWorkspace(page, place);
        await page.goBack();
        await expect(page).toHaveURL(/\/properties$/);
        await expect(link).toBeVisible();
      }
    });
  });

test('Enter opens a building, and the keyboard shows where it is', async ({ page }) => {
  const [place] = await buildings();
  await signInTo(page, '/properties');
  const link = nameOf(page, place);
  await page.getByRole('button', { name: 'List', exact: true }).focus();
  for (let i = 0; i < 80 && !(await link.evaluate((el) => el === document.activeElement)); i++)
    await page.keyboard.press('Tab');
  await expect(link).toBeFocused();
  const ring = await link.evaluate((el) => {
    const { outlineStyle, outlineWidth } = getComputedStyle(el);
    return { visible: el.matches(':focus-visible'), outlineStyle, outlineWidth };
  });
  expect(ring).toEqual({ visible: true, outlineStyle: 'solid', outlineWidth: '2px' });
  await page.keyboard.press('Enter');
  await expectWorkspace(page, place);
});

test('moving from one property to another lands on the second property', async ({ page }) => {
  const places = await buildings();
  await signInTo(page, '/properties');
  for (let i = 0; i + 1 < places.length; i++) {
    await page.goto(places[i].href);
    await expectWorkspace(page, places[i]);
    await page.evaluate(
      (href) =>
        (window as unknown as { next: { router: { push(h: string): void } } }).next.router.push(
          href,
        ),
      places[i + 1].href,
    );
    await expectWorkspace(page, places[i + 1]);
  }
});

test('workspace tabs still switch under the property loading boundary', async ({ page }) => {
  const place = (await buildings()).find(({ name }) => name === 'Maple Court')!;
  await signInTo(page, place.href);
  await expectWorkspace(page, place);
  for (const [label, path] of [
    ['Leases', '/leases'],
    ['Payments', '/payments'],
    ['Repairs', '/maintenance'],
    ['Media', '/media'],
    ['Overview', ''],
  ] as const) {
    await tabs(page).getByRole('link', { name: label, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${place.href}${path}$`), { timeout: 10_000 });
    await expect(page.getByLabel('Loading page')).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByRole('heading', { level: 1, name: place.name })).toBeVisible();
  }
});

test('opens what was clicked last, also when the page before it arrives late', async ({ page }) => {
  const place = (await buildings()).find(({ name }) => name === 'Maple Court')!;
  const leases = `${place.href}/leases`;
  // The app asks twice about a page that a link leads to: first what it is made of, then for what
  // stands there while it loads. Once that has arrived, a click opens it at once.
  let ahead = false;
  const arrived = (request: Request) => {
    const headers = request.headers();
    ahead ||=
      new URL(request.url()).pathname === leases &&
      'next-router-prefetch' in headers &&
      !('next-router-segment-prefetch' in headers);
  };
  // Some versions of Chrome report an answer as aborted although it arrived in full.
  page.on('requestfinished', arrived);
  page.on('requestfailed', arrived);
  await signInTo(page, place.href);
  await expectWorkspace(page, place);
  test.skip(
    (await page.locator('script[src*="/chunks/main-app.js"]').count()) > 0,
    'The dev server shows a page only once it has loaded.',
  );
  await expect.poll(() => ahead).toBe(true);
  const first = await holdBack(page, leases);
  const second = await holdBack(page, `${place.href}/edit`);
  await tabs(page).getByRole('link', { name: 'Leases', exact: true }).click();
  // Back only knows of a page that had begun to open when the next one was asked for.
  await expect(page).toHaveURL(new RegExp(`${leases}$`));
  await page.getByRole('link', { name: 'Edit property' }).click();
  await first();
  await second();
  await expect(page.getByRole('heading', { name: 'Edit property', exact: true })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${place.href}/edit$`));

  // The leases were left before they had loaded, so they load now.
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`${leases}$`));
  await expect(page.getByLabel('Loading page')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByRole('heading', { name: /^Current/ })).toBeVisible();
});
