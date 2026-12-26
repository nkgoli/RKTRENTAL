import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { expect, test, type Page } from '@playwright/test';
import sharp from 'sharp';
import { hashPassword } from '../../src/lib/auth/password';
import { device, phone } from '../auth/by-email';
import { office, PASSWORD } from '../homes/office';
import { fits, seen, signInTo } from '../lease-create/editor';

/** The landlord writes at a computer, the tenants have a phone. */
const db = new PrismaClient();
test.afterAll(() => db.$disconnect());

const DAY = 86_400_000;

/** Maple Court: Alex has a login, Mia and Lee have just moved in together, and two others have none. */
async function court() {
  const landlord = await office(db);
  const { organizationId, vacant: unitId, paid } = landlord;
  const passwordHash = await hashPassword(PASSWORD);
  const resident = async (name: string, id: string = randomUUID()) => {
    const email = `${name.split(' ')[0].toLowerCase()}-${randomUUID()}@example.test`;
    const { id: userId } = await db.user.create({
      data: { organizationId, name, email, passwordHash, role: 'TENANT' },
    });
    await db.tenant.upsert({
      where: { id },
      update: { email, userId },
      create: { id, organizationId, name, email, userId },
    });
    return { id, email };
  };
  const { tenantId } = await db.leaseTenant.findFirstOrThrow({ where: { leaseId: paid.id } });
  const alex = await resident('Alex Rivera', tenantId);
  const mia = await resident('Mia Chen');
  const lee = await resident('Lee Fox');
  const today = Date.parse(new Date().toISOString().slice(0, 10));
  const { id: leaseId } = await db.lease.create({
    data: {
      ...{ organizationId, unitId, monthlyRent: '1900.00', deposit: '0', status: 'ACTIVE' },
      ...{ startDate: new Date(today - DAY), endDate: new Date(today + 364 * DAY) },
    },
  });
  for (const { id } of [mia, lee])
    await db.leaseTenant.create({ data: { organizationId, leaseId, tenantId: id } });
  await db.unit.update({ where: { id: unitId }, data: { status: 'OCCUPIED' } });
  return { ...landlord, alex, mia, lee };
}

const photo = async (name: string) => ({
  name,
  mimeType: 'image/jpeg',
  buffer: await sharp({ create: { width: 2400, height: 1600, channels: 3, background: '#88aadd' } })
    .jpeg()
    .toBuffer(),
});
const pdf = (name: string, bytes = 0) => ({
  name,
  mimeType: 'application/pdf',
  buffer: Buffer.concat([
    Buffer.from('%PDF-1.4\n'),
    Buffer.alloc(bytes, ' '),
    Buffer.from('\n%%EOF\n'),
  ]),
});

/** As a person sees it, and as an accessibility check does. */
async function check(page: Page) {
  await seen(page);
  await fits(page);
}
const talk = (page: Page) => page.getByRole('log');
const box = (page: Page) => page.getByRole('textbox', { name: /^Message / });
const messages = (page: Page) => page.getByRole('link', { name: /^Messages/ });
const attach = (page: Page) => page.getByLabel('Attach files');
async function write(page: Page, words: string) {
  await box(page).fill(words);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(talk(page).getByText(words)).toBeVisible();
  await expect(talk(page)).not.toContainText('Sending');
}

test('a landlord and a tenant write to each other', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { email, organizationId, alex } = await court();
  await signInTo(page, '/dashboard', email, PASSWORD);
  await messages(page).click();
  await expect(page).toHaveURL(/\/inbox$/);
  await expect(page.getByText('None yet')).toBeVisible();
  await check(page);

  // Everything can be done from the keyboard.
  await page.getByRole('link', { name: 'New message' }).click();
  const search = page.getByRole('searchbox', { name: 'Name or home' });
  await expect(search).toBeFocused();
  await check(page);
  await page.keyboard.type('riv');
  await expect(page.getByRole('group', { name: 'Tenants' }).getByRole('link')).toHaveText([
    /Alex Rivera/,
  ]);
  await page.keyboard.press('Enter');
  await expect(box(page)).toBeFocused();
  await expect(box(page)).toHaveAccessibleName('Message Alex');
  await page.keyboard.type('Hello Alex!');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('The painter comes on Friday.');
  await attach(page).setInputFiles([await photo('door.jpg'), pdf('Colors.pdf')]);
  await expect(page.getByRole('img', { name: 'door.jpg' })).toBeVisible();
  await check(page);
  await box(page).press('Enter');
  await expect(talk(page).getByText('The painter comes on Friday.')).toBeVisible();
  await expect(talk(page)).toContainText('Sent');
  await expect(box(page)).toHaveValue('');
  await expect(page.getByRole('img', { name: 'door.jpg' })).toHaveCount(0);
  await check(page);

  // The email about it leads there.
  const mails = () =>
    db.emailDelivery.findMany({
      where: { organizationId, kind: 'MESSAGE' },
      orderBy: { sentAt: 'asc' },
    });
  await expect.poll(async () => (await mails()).length).toBe(1);
  const [{ id, recipient, subject }] = await mails();
  expect([recipient, subject]).toEqual([alex.email, 'Message from Morgan Manager']);
  const kept = await page.context().newPage();
  await kept.setViewportSize(phone);
  await kept.goto(`/sandbox/mail/${id}`);
  const reply = kept.frameLocator('iframe').getByRole('link', { name: 'Reply' });
  const { pathname, search: query } = new URL((await reply.getAttribute('href'))!);
  await check(kept);
  await kept.close();

  const theirs = await device(browser, phone);
  await signInTo(theirs, pathname + query, alex.email, PASSWORD);
  await expect(theirs.getByRole('heading', { level: 1 })).toHaveText('Messages');
  await expect(talk(theirs).getByText('The painter comes on Friday.')).toBeVisible();
  await expect(talk(theirs).getByText('Morgan Manager')).toBeVisible();
  await check(theirs);
  await talk(theirs).getByRole('button', { name: 'Open door.jpg' }).click();
  const viewer = theirs.getByRole('dialog', { name: 'Photos' });
  await expect(viewer.getByRole('img', { name: 'door.jpg' })).toBeVisible();
  await expect(viewer.getByRole('link', { name: 'Download door.jpg' })).toBeVisible();
  await check(theirs);
  await viewer.getByRole('button', { name: 'Close' }).click();
  const paper = await talk(theirs)
    .getByRole('link', { name: /Colors\.pdf/ })
    .getAttribute('href');
  const opened = await theirs.request.get(paper!);
  expect([opened.status(), opened.headers()['content-type']]).toEqual([200, 'application/pdf']);
  await write(theirs, 'Friday is fine. Thank you!');
  await check(theirs);

  // It appears where the landlord still has the conversation open.
  await expect(talk(page).getByText('Friday is fine. Thank you!')).toBeVisible({ timeout: 20_000 });
  await expect(talk(page)).toContainText('Seen');

  // What comes while they do something else waits for them on Today.
  await page.goto('/dashboard');
  await write(theirs, 'Is the gate open on Sundays?');
  await page.reload();
  await expect(messages(page)).toHaveAccessibleName(/1 unread$/);
  const row = page
    .getByRole('region', { name: 'Now' })
    .getByRole('listitem')
    .filter({ hasText: 'Message from Alex Rivera' });
  await expect(row).toContainText('Is the gate open on Sundays?');
  await check(page);
  await row.getByRole('link', { name: /^Reply/ }).click();
  await expect(talk(page).getByText('Is the gate open on Sundays?')).toBeVisible();
  await page.getByLabel('More about Alex Rivera').click();
  await page.getByRole('button', { name: 'Mark as unread' }).click();
  await expect(talk(page)).toHaveCount(0);
  const line = page.getByRole('main').getByRole('listitem').getByRole('link');
  await expect(line).toHaveAccessibleName(/^\S+ Alex Rivera Maple Court \(unread\)/);
  await line.click();
  await write(page, 'Yes, until 8.');
  await page.goto('/dashboard');
  await expect(messages(page)).toHaveAccessibleName('Messages');
});

test('a message whose answer got lost is sent again, and comes once', async ({ page }) => {
  const { email, organizationId, alex } = await court();
  await signInTo(page, `/inbox?with=${alex.id}`, email, PASSWORD);
  await page.route(
    '**/api/messages',
    async (route) => {
      await route.fetch();
      await route.abort();
    },
    { times: 1 },
  );
  await box(page).fill('Is anybody there?');
  await box(page).press('Enter');
  await expect(talk(page).getByRole('alert')).toContainText('Not sent');
  await check(page);
  await talk(page).getByRole('button', { name: 'Try again' }).click();
  await expect(talk(page)).toContainText('Sent');
  await expect(talk(page).getByText('Is anybody there?')).toHaveCount(1);
  expect(await db.message.count({ where: { organizationId } })).toBe(1);
});

test('a whole building gets one message, and two who share a home read it together', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const { email, mia, lee } = await court();
  await signInTo(page, '/inbox?new=1', email, PASSWORD);
  await page.getByRole('link', { name: /Everyone/ }).click();
  await expect(box(page)).toHaveAccessibleName('Message everyone at Maple Court');
  await box(page).fill('The water is off on Friday from 9 to 11.');
  // A line break: only the button sends something to so many.
  await box(page).press('Enter');
  await expect(box(page)).toHaveValue(/11\.\n$/);
  await check(page);
  await page.getByRole('button', { name: 'Send to 4 homes' }).click();
  await expect(page).toHaveURL(/\/inbox\?sent=/);
  const all = page.getByRole('complementary', { name: 'Everyone at Maple Court' });
  await expect(all).toContainText('Seen by 0 of 4 homes');
  await check(page);

  const first = await device(browser, phone);
  await signInTo(first, '/home', mia.email, PASSWORD);
  await expect(messages(first)).toHaveAccessibleName(/1 unread$/);
  await check(first);
  await messages(first).click();
  await expect(talk(first)).toContainText('Everyone at Maple Court');
  await write(first, 'Also the hot water?');
  await check(first);
  // What Mia asks alone is nothing to Lee.
  await first.getByRole('link', { name: 'Only you' }).click();
  await write(first, 'Can I pay my part on the 5th?');

  const second = await device(browser, phone);
  await signInTo(second, '/messages', lee.email, PASSWORD);
  await expect(talk(second).getByText('Also the hot water?')).toBeVisible();
  await expect(talk(second).getByText('Mia Chen')).toBeVisible();
  await expect(second.getByRole('link', { name: 'You and Mia' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await second.getByRole('link', { name: 'Only you' }).click();
  await expect(second).toHaveURL(new RegExp(`with=${lee.id}$`));
  await expect(second.getByText('Can I pay my part on the 5th?')).toHaveCount(0);
  await check(second);

  await page.reload();
  await expect(all).toContainText('Seen by 1 of 4 homes');
  await expect(messages(page)).toHaveAccessibleName('Messages');
  const rows = page.getByRole('main').getByRole('listitem').getByRole('link');
  await expect(rows.filter({ hasText: '(unread)' })).toHaveText([
    /Mia Chen.*Can I pay my part on the 5th\?/,
    /(Mia Chen, Lee Fox|Lee Fox, Mia Chen) Maple Court.*Mia: Also the hot water\?/,
  ]);
});

test('what is written before the page’s script is there is not lost', async ({ page }) => {
  const { email, alex } = await court();
  await signInTo(page, '/dashboard', email, PASSWORD);
  const scripts = '**/_next/static/**/*.js';
  await page.context().route(scripts, (route) => route.abort());
  await page.goto(`/inbox?with=${alex.id}`);
  await box(page).fill('Written without it');
  await attach(page).setInputFiles(pdf('Plan.pdf'));
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(talk(page).getByText('Written without it')).toBeVisible();
  await expect(talk(page).getByRole('link', { name: /Plan\.pdf/ })).toBeVisible();
  await page.context().unroute(scripts);

  let arrive = () => {};
  const held = new Promise<void>((done) => (arrive = done));
  await page.context().route(scripts, async (route) => {
    await held;
    await route.continue();
  });
  await page.reload({ waitUntil: 'commit' });
  await box(page).fill('Written while it came');
  arrive();
  // The page knows what time it is here once its script is there.
  await expect(talk(page).getByRole('heading', { name: 'Today' })).toBeVisible();
  await expect(box(page)).toHaveValue('Written while it came');
  await box(page).press('Enter');
  await expect(talk(page).getByText('Written while it came')).toBeVisible();
  await expect(talk(page)).toContainText('Sent');
});

test('a large file arrives whole', async ({ page }) => {
  const { email, alex } = await court();
  await signInTo(page, `/inbox?with=${alex.id}`, email, PASSWORD);
  const large = pdf('Plans.pdf', 12 * 1024 * 1024);
  await attach(page).setInputFiles(large);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(talk(page)).toContainText('Sent', { timeout: 20_000 });
  const paper = talk(page).getByRole('link', { name: /Plans\.pdf/ });
  await expect(paper).toContainText('12.0 MB');
  const opened = await page.request.get((await paper.getAttribute('href'))!);
  expect((await opened.body()).equals(large.buffer)).toBe(true);
});
