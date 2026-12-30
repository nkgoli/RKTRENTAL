import { expect, test, type Page } from '@playwright/test';

const managerEmail = 'jordan.mills@rocketrental.example';
const managerPassword = process.env.ROCKETRENTAL_DEMO_MANAGER_PASSWORD ?? 'JordanDemo#2026';

// 1x1 transparent PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

async function signIn(page: Page) {
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill(managerEmail);
  await page.getByLabel('Password').fill(managerPassword);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.waitForLoadState('networkidle');
}

const tab = (page: Page, label: string) =>
  page
    .getByRole('navigation', { name: 'Workspace sections' })
    .getByRole('link', { name: label, exact: true });

async function addProperty(
  page: Page,
  name: string,
  type: 'Multi-unit building' | 'Single-unit home',
) {
  await page.goto('/properties/new');
  const form = page.locator('main form');
  await expect(form).toBeVisible({ timeout: 15_000 });
  await form.getByLabel(/^Name/).fill(name);
  await form.getByRole('combobox', { name: 'Type', exact: true }).selectOption({ label: type });
  await form.getByLabel('Street address').fill('77 Test Lane');
  await form.getByLabel('City').fill('Austin');
  await form.getByLabel('State').fill('TX');
  await form.getByLabel('ZIP').fill('78704');
  if (type === 'Multi-unit building') await form.getByLabel('Number of units').fill('1');
  await form.getByRole('button', { name: 'Add home' }).click();
  await expect(page).toHaveURL(/\/properties\/[^/]+$/);
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
}

test('add a property, add a unit, open the unit', async ({ page }) => {
  const name = `Pine Court ${Date.now()}`;
  await signIn(page);

  // Server-side validation shows field errors without creating anything.
  await page.goto('/properties/new');
  await expect(page.getByRole('heading', { name: 'New home', exact: true })).toBeVisible({
    timeout: 15_000,
  });
  const blank = page.locator('main form');
  await blank
    .getByRole('combobox', { name: 'Type', exact: true })
    .selectOption({ label: 'Multi-unit building' });
  await blank.getByRole('button', { name: 'Add home' }).click();
  await expect(blank.getByText('Enter at least 1 unit.')).toBeVisible();
  await blank.getByLabel('Number of units').fill('1');
  await blank.getByRole('button', { name: 'Add home' }).click();
  await expect(blank.getByText('Street address is required')).toBeVisible();
  await expect(blank.getByLabel('Street address')).toBeFocused();
  await expect(blank.getByLabel('Number of units')).toHaveValue('1');

  await addProperty(page, name, 'Multi-unit building');

  // Add a unit.
  const units = page.locator('#units');
  const addUnit = page.getByRole('dialog', { name: 'Add unit' });
  await page.getByRole('button', { name: 'Add unit' }).first().click();
  await addUnit.getByLabel('Unit number').fill('6A');
  await addUnit.getByLabel('Asking rent').fill('$1,750');
  await addUnit.getByRole('button', { name: 'Save unit' }).click();
  await expect(addUnit).toBeHidden();
  const unit = units.getByRole('link', { name: 'Open unit 6A' });
  await expect(unit).toBeVisible();

  // Duplicate unit numbers are rejected, and the form stays open with what was typed.
  await page.getByRole('button', { name: 'Add unit' }).first().click();
  await addUnit.getByLabel('Unit number').fill('6A');
  await addUnit.getByRole('button', { name: 'Save unit' }).click();
  await expect(addUnit.getByText('already has a unit with that number')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(addUnit).toBeHidden();

  // Upload a property photo through the storage API.
  await tab(page, 'Media').click();
  await page.locator('#photos input[type="file"]').first().setInputFiles({
    name: 'front.png',
    mimeType: 'image/png',
    buffer: PNG,
  });
  await expect(page.getByLabel('Property photos').getByText('front.png')).toBeVisible();

  // Open the unit.
  await tab(page, 'Overview').click();
  await unit.click();
  await expect(page).toHaveURL(/\/properties\/[^/?]+\?unit=[^/]+$/);
  await expect(page.getByRole('heading', { level: 1, name: `${name} · Unit 6A` })).toBeVisible();
  await expect(page.getByText('Lease timeline')).toBeVisible();
  await expect(page.getByText('No active lease on this unit.')).toBeVisible();
  // Rent comps are scoped to this unit.
  const unitUrl = new URL(page.url());
  const propertyId = unitUrl.pathname.split('/')[2];
  const unitId = unitUrl.searchParams.get('unit');

  // Edit the unit.
  const facts = page.locator('#unit-facts');
  await facts.getByRole('button', { name: 'Edit unit' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit unit' });
  await edit.getByLabel('Bedrooms').fill('3');
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(edit).toHaveCount(0);
  await expect(facts.getByRole('button', { name: 'Edit unit' })).toBeVisible();
  await expect(facts.getByText('3', { exact: true })).toBeVisible();

  // Unit photo upload.
  await tab(page, 'Media').click();
  await page.locator('#photos input[type="file"]').first().setInputFiles({
    name: 'kitchen.png',
    mimeType: 'image/png',
    buffer: PNG,
  });
  await expect(page.getByLabel('Unit photos').getByText('kitchen.png')).toBeVisible();

  await page.goto(`/rent-comps?unit=${unitId}`);
  await expect(page).toHaveURL(`/properties/${propertyId}/listing?unit=${unitId}`);
});

test('single-unit property links straight to its one unit; archive hides it', async ({ page }) => {
  const name = `Birch House ${Date.now()}`;
  await signIn(page);
  await addProperty(page, name, 'Single-unit home');

  await expect(page.getByRole('button', { name: 'Add unit' })).toHaveCount(0);
  // A single-family property has no unit list: its overview is the one unit.
  await expect(page.locator('#units')).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Switch unit' })).toHaveCount(0);
  await page.getByText('Lease timeline').click();
  await expect(page.getByTestId('lease-timeline')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  // The house is its one unit: its facts are here, and it goes only as a whole.
  await expect(page.getByRole('heading', { name: 'Home facts' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^(Delete|Archive)/ })).toHaveText([
    'Delete property',
    'Archive property',
  ]);

  // Edit on its dedicated page, then archive from the property overview.
  await page.getByRole('main').getByRole('link', { name: 'Homes', exact: true }).click();
  await page.getByRole('link', { name, exact: true }).click();
  const details = page.locator('#property-facts');
  await page.getByRole('link', { name: 'Edit property' }).click();
  await expect(page.getByRole('heading', { name: 'Edit property', exact: true })).toBeVisible();
  await page.getByLabel(/^Year built/).fill('2011');
  await page.getByRole('button', { name: 'Save property' }).click();
  await expect(details.getByText('2011')).toBeVisible();

  await page.getByRole('button', { name: 'Archive property' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Archive property' }).click();
  await expect(page.getByRole('button', { name: 'Restore property' })).toBeVisible();
  await page.goto('/properties');
  await expect(page.getByRole('heading', { name: 'Homes', level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: new RegExp(name) })).toHaveCount(0);

  await page.goto('/properties?filter=archived');
  await expect(page.getByRole('link', { name: new RegExp(name) }).first()).toBeVisible();
});

test('seeded Maple Court shows its units and the 4B lease', async ({ page }) => {
  await signIn(page);
  await page.goto('/properties');
  await page.getByRole('link', { name: 'Maple Court', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Maple Court' })).toBeVisible();
  await page.locator('#units').getByRole('link', { name: 'Open unit 4B' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Maple Court · Unit 4B' }),
  ).toBeVisible();
  await expect(
    page.locator('a[href^="/tenants/"]', { hasText: 'Alex Rivera' }).first(),
  ).toHaveAttribute('href', /\/tenants\//);
  await expect(page.getByRole('link', { name: 'View lease', exact: true })).toHaveAttribute(
    'href',
    /\/leases\//,
  );
  await expect(page.getByRole('heading', { name: '1 open repair' })).toBeVisible();
  // A unit with leases, repairs and costs of its own stays on record.
  await page.getByRole('button', { name: 'Delete unit' }).click();
  const kept = page.getByRole('dialog', { name: 'Unit 4B can’t be deleted' });
  await expect(kept).toContainText(
    /It still has 1 lease, \d+ repairs?, and \d+ costs?\. Archive it/,
  );
  await kept.getByRole('button', { name: 'Cancel' }).click();
});

test('unit switcher keeps the tab; timeline, applications, leases and maintenance states', async ({
  page,
}) => {
  await signIn(page);
  await page.goto('/properties');
  await page.getByRole('link', { name: 'Maple Court', exact: true }).click();
  const switcher = page.getByRole('combobox', { name: 'Switch unit' });
  await expect(switcher).toBeVisible();

  // Property overview: one timeline row per unit, today marker, payments strip.
  const timeline = page.getByTestId('lease-timeline');
  await page.getByText('Lease timeline', { exact: true }).click();
  await expect(timeline).toBeVisible();
  expect(await timeline.locator('[data-unit-row]').count()).toBeGreaterThan(1);
  await expect(timeline.getByTestId('timeline-today')).toHaveCount(
    await timeline.locator('[data-unit-row]').count(),
  );
  await expect(page.getByLabel('Payments this month')).toBeVisible();

  // Switch to a unit on the Leases tab: same tab, ?unit= set.
  await tab(page, 'Leases').click();
  await expect(page).toHaveURL(/\/leases$/);
  await switcher.selectOption({ label: 'Unit 4B · Alex Rivera' });
  await expect(page).toHaveURL(/\/leases\?unit=/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Maple Court · Unit 4B' }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Set up lease' })).toHaveAttribute(
    'href',
    /^\/leases\/new\?.*\bunit=seed-unit-maple-11$/,
  );
  await expect(page.getByRole('heading', { name: /^Current/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Drafts/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Past/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Alex Rivera' }).first()).toBeVisible();

  // Unit overview: a single timeline row for the unit.
  await tab(page, 'Overview').click();
  await expect(page).toHaveURL(/\?unit=/);
  await expect(page.getByTestId('lease-timeline').locator('[data-unit-row]')).toHaveCount(1);

  // Applications: settings and groups; no public apply page exists, so no share link is offered.
  await tab(page, 'Applications').click();
  await expect(page).toHaveURL(/\/applications\?unit=/);
  await expect(page.getByLabel('Application link')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Application settings' })).toHaveAttribute(
    'href',
    '/integrations#screening-providers',
  );
  await switcher.selectOption({ label: 'Maple Court · all units' });
  await expect(page).toHaveURL(/\/applications$/);

  // Repairs: a new property has none, and the first one can be added.
  const name = `Elm Row ${Date.now()}`;
  await addProperty(page, name, 'Single-unit home');
  await tab(page, 'Repairs').click();
  await expect(page.getByRole('heading', { name: 'No repairs yet' })).toBeVisible();
  await page.getByRole('link', { name: 'New repair' }).click();
  const form = page.getByRole('form', { name: 'New repair' });
  await form.getByRole('textbox', { name: 'Title', exact: true }).fill('Kitchen sink leak');
  await form.getByRole('button', { name: 'Save repair' }).click();
  await form.getByRole('link', { name: 'Back to repairs' }).click();
  await expect(page).toHaveURL(/\/properties\/[^/]+\/maintenance/);
  await expect(page.getByRole('link', { name: 'Kitchen sink leak' })).toBeVisible();
});
