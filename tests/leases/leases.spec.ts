import { expect, test, type Page } from '@playwright/test';
import { clause, editor, fits, openLease, signInTo } from '../lease-create/editor';
import { inputDate, sampleLease } from '../support/sample-lease';

const signed = '/leases/seed-lease-maple-11';
const sections = (page: Page) => page.getByRole('navigation', { name: 'Lease sections' });

test('manager reviews lease tabs, Alex Rivera detail, and uploads a lease document', async ({
  page,
}) => {
  await signInTo(page, '/leases');
  await expect(page.getByRole('heading', { name: 'Leases', level: 1 })).toBeVisible();
  const tabs = page.getByRole('navigation', { name: 'Sections' });
  for (const name of [/^Active \d+$/, /^Expiring soon \d+$/, /^Drafts \d+$/, /^Ended \d+$/])
    await expect(tabs.getByRole('link', { name })).toBeVisible();
  const search = page.getByRole('searchbox', { name: 'Search leases' });
  await search.fill('Alex Rivera');
  await search.press('Enter');
  await expect(page).toHaveURL(/q=Alex\+Rivera/);
  await expect(page.locator('tbody tr', { hasText: 'Alex Rivera' })).toBeVisible();
  for (const [name, tab] of [
    [/^Expiring soon/, 'expiring'],
    [/^Drafts/, 'drafts'],
    [/^Ended/, 'ended'],
  ] as const) {
    await tabs.getByRole('link', { name }).click();
    await expect(page).toHaveURL(new RegExp(`tab=${tab}`));
  }

  await page.goto(signed);
  await expect(
    page.getByRole('heading', { name: 'Maple Court · Unit 4B', level: 1 }),
  ).toBeVisible();
  const details = page.getByRole('complementary', { name: 'Lease details' });
  await expect(details.getByRole('region', { name: 'Tenants' })).toContainText('Alex Rivera');
  await expect(details.getByRole('link', { name: 'Maple Court' })).toHaveAttribute(
    'href',
    '/properties/seed-property-maple',
  );
  await expect(page.getByRole('link', { name: 'Renew lease' })).toHaveAttribute(
    'href',
    '/leases/new?renew=seed-lease-maple-11',
  );
  for (const [name, heading] of [
    ['Agreement', 'Signatures'],
    ['Payments', 'Rent ledger'],
    ['Activity', 'Activity'],
    ['Documents', 'Lease documents'],
  ]) {
    const link = sections(page).getByRole('link', { name, exact: true });
    await link.click();
    await expect(link).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
  }

  const name = `Lease flow ${Date.now()}.pdf`;
  await page
    .getByRole('region', { name: 'Upload lease document' })
    .getByLabel('Choose files')
    .setInputFiles({
      name,
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF\n'),
    });
  const file = page.locator('article', { hasText: name });
  await expect(file.getByText(name, { exact: true })).toBeVisible();
  const href = await file
    .getByRole('link', { name: /Download/ })
    .first()
    .getAttribute('href');
  expect(href).toMatch(/^\/api\/files\/[^/]+\/download$/);
  const response = await page.request.get(href!);
  expect(response.ok()).toBe(true);
  expect(response.headers()['content-disposition']).toContain('attachment');
  // Other tests look at this lease as well.
  const { origin } = new URL(page.url());
  const gone = await page.request.delete(href!.replace('/download', ''), { headers: { origin } });
  expect(gone.ok()).toBe(true);
});

test('lease pages require a manager session', async ({ page }) => {
  await page.goto('/leases');
  await expect(page).toHaveURL(/\/sign-in/);
});

test('a lease is worked with from the keyboard and on a phone', async ({ page }) => {
  await signInTo(page, '/leases/seed-lease-maple-1');
  await sections(page).getByRole('link', { name: 'Overview', exact: true }).focus();
  await page.keyboard.press('Tab');
  const agreement = sections(page).getByRole('link', { name: 'Agreement', exact: true });
  await expect(agreement).toBeFocused();
  await page.keyboard.press('Enter');
  const notice = page.getByRole('region', { name: 'Notice', exact: true });
  await notice.getByText('Record notice', { exact: true }).click();
  // Opening it moves to the first field; closing it returns to the button.
  await expect(notice.getByLabel('Notice given')).toBeFocused();
  await expect(notice.getByLabel('Planned move-out')).toBeVisible();
  await notice.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(notice.getByText('Record notice', { exact: true })).toBeFocused();
  await expect(notice.getByLabel('Notice given')).toBeHidden();

  // Ending a lease asks first; cancelling records nothing.
  const end = page.getByRole('button', { name: 'Terminate lease', exact: true });
  await end.click();
  const confirm = page.getByRole('dialog', { name: 'Terminate this lease?' });
  await expect(confirm.getByRole('button', { name: 'Terminate lease' })).toBeVisible();
  await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(confirm).toBeHidden();
  await expect(end).toBeFocused();

  await page.setViewportSize({ width: 390, height: 844 });
  for (const name of ['Overview', 'Agreement', 'Documents', 'Payments', 'Activity']) {
    const link = sections(page).getByRole('link', { name, exact: true });
    await link.click();
    await expect(link).toHaveAttribute('aria-current', 'page');
    await fits(page);
  }
});

test('a signed lease is renewed, and the renewal keeps its people', async ({ page }) => {
  await signInTo(page, `${signed}?tab=agreement`);
  await expect(page.getByRole('region', { name: 'Signatures' })).toContainText('Signed');
  // Its terms can be changed, but nobody writes it anew.
  await expect(page.getByRole('button', { name: 'Edit terms' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit lease' })).toHaveCount(0);

  await openLease(page, 'renew=seed-lease-maple-11&fresh=1');
  await expect(editor(page)).toContainText('The current lease ends');
  const { nextStart } = await sampleLease();
  await expect(page.getByLabel('Starts')).toHaveValue(inputDate(nextStart));
  await expect(page.getByRole('list', { name: 'Selected tenants' })).toContainText('Alex Rivera');
  await page.getByLabel('Each month').fill('1900.00');
  await expect(clause(page, 'Rent')).toContainText('$1,900.00');
  // The deposit Alex paid is carried over, so it is not charged a second time.
  await expect(page.getByText('$1,850.00 already held')).toBeVisible();
  const charged = (name: string) =>
    page.getByRole('article').getByRole('row').filter({ hasText: name });
  await expect(charged('Security deposit')).toContainText('Already held');
  await expect(charged('Due at start')).toContainText('$1,900.00');
});
