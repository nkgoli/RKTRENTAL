import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { hashPassword } from '../../src/lib/auth/password';
import { connect } from '../../src/lib/db/connect';
import { createDraft, createHome } from '../db/home';
import { fits, ready, seen, sign, signInTo } from '../lease-create/editor';
import { choosePassword, desktop, device, openEmail, phone } from './by-email';

/** Logins and leases by email, as a sandbox has them: nothing leaves, every email can be opened. */

const client = connect();
test.afterAll(() => client.$disconnect());

const PASSWORD = { manager: 'MorganDemo#2026', owner: 'OliveDemo#2026', tenant: 'NiaDemo#2026' };

/** A landlord per test: what people signed has to stay, and no other test comes across it. */
async function office() {
  const home = await createHome(client);
  const { organizationId } = home;
  const address = (name: string) => `${name}-${randomUUID()}@example.test`;
  const manager = await client.user.create({
    data: {
      organizationId,
      role: 'MANAGER',
      name: 'Morgan Manager',
      email: address('morgan'),
      passwordHash: await hashPassword(PASSWORD.manager),
    },
  });
  const nia = await client.tenant.create({
    data: { organizationId, name: 'Nia Newcomer', email: address('nia') },
  });
  return { home, manager, nia: { ...nia, email: nia.email! }, address };
}

/** In the dialog that shows who signs. */
async function sent(page: Page) {
  await page
    .getByRole('dialog', { name: 'Send to sign' })
    .getByRole('button', { name: 'Send', exact: true })
    .click();
  await expect(page.getByRole('group', { name: 'Lease sent' })).toBeVisible({ timeout: 20_000 });
}
async function send(page: Page) {
  await page.getByRole('button', { name: 'Send to sign' }).click();
  await sent(page);
}

test('a new tenant and the owner sign a lease from their emails', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { home, manager, nia } = await office();
  const { organizationId, owner } = home;
  const place = 'Test Oaks · Unit 1';
  const { leaseId } = await createDraft(client, home, {
    tenantIds: [nia.id],
    primaryTenantId: nia.id,
  });

  await signInTo(page, `/leases/new?draft=${leaseId}`, manager.email, PASSWORD.manager);
  await ready(page);
  await send(page);
  await expect(page.getByText('Sandbox: emails aren’t sent.')).toBeVisible();
  await seen(page);
  await page.setViewportSize(phone);
  await fits(page);
  await page.setViewportSize(desktop);
  const signers = page.getByRole('list', { name: 'Signers' });
  const emailTo = (name: string) => signers.getByRole('link', { name: `View email to ${name}` });
  const forNia = await openEmail(
    client,
    emailTo(nia.name),
    `Your lease for ${place} is ready to sign`,
    'Review and sign',
  );
  const forOlive = await openEmail(
    client,
    emailTo(owner.name),
    `The lease for ${place} is ready to sign`,
    'Review and sign',
  );

  // Neither had a login: the email leads to one, and on to the lease.
  const theirs = await device(browser, phone);
  await choosePassword(theirs, forNia, nia.name, PASSWORD.tenant);
  await expect(theirs).toHaveURL(new RegExp(`/sign/leases/${leaseId}$`));
  await sign(theirs, nia.name);
  await theirs.context().close();

  // Only who has not signed yet is reminded.
  await page.goto(`/leases/${leaseId}?tab=agreement`);
  const view = page.getByRole('region', { name: 'Signatures' });
  const remind = view.getByRole('button', { name: 'Send reminder' });
  await remind.click();
  await expect(view.getByRole('alert')).toHaveText('Just sent. Try again in a minute.');
  await client.emailDelivery.updateMany({
    where: { organizationId },
    data: { sentAt: new Date(Date.now() - 120_000) },
  });
  const latest = view.getByRole('link', { name: /^View email/ });
  const first = (await latest.getAttribute('href'))!;
  await remind.click();
  await expect(page.getByText('Sandbox email ready to view').first()).toBeVisible();
  await expect(latest).not.toHaveAttribute('href', first);
  await expect(latest).toHaveAccessibleName(`View email to ${owner.name}`);
  const reminder = await openEmail(
    client,
    latest,
    `Reminder: the lease for ${place} is ready to sign`,
    'Review and sign',
  );
  expect(new URL(reminder).pathname).toMatch(/^\/welcome\//);

  // The first email still works, and so does the newer one.
  const olive = await device(browser);
  await choosePassword(olive, forOlive, owner.name, PASSWORD.owner);
  await expect(olive).toHaveURL(new RegExp(`/sign/leases/${leaseId}$`));
  await olive.goto(reminder);
  await expect(olive).toHaveURL(new RegExp(`/sign/leases/${leaseId}$`));
  await sign(olive, owner.name);
  await olive.context().close();
  await expect
    .poll(async () => {
      const mails = await client.emailDelivery.findMany({
        where: { organizationId, kind: 'LEASE_SIGNED' },
      });
      return mails.map(({ recipient }) => recipient).sort();
    })
    .toEqual([manager.email, nia.email, owner.email].sort());

  // From then on the same link asks for the password they chose.
  const later = await device(browser, phone);
  await later.goto(forNia);
  await expect(later.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await later.getByLabel('Password', { exact: true }).fill(PASSWORD.tenant);
  await later.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(later).toHaveURL(new RegExp(`/sign/leases/${leaseId}$`));
  await expect(later.getByText('You signed this lease.')).toBeVisible();
  await later.context().close();
});

test('a tenant is invited from their page, and invited again when their email changes', async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  const { home, manager, nia, address } = await office();
  const { organizationId } = home;
  await signInTo(page, `/tenants/${nia.id}`, manager.email, PASSWORD.manager);
  const login = page.locator('#login');
  await expect(login).toContainText('No login');
  await login.getByRole('button', { name: 'Send invite' }).click();
  await expect(login).toContainText('Invited');
  const invite = await openEmail(
    client,
    login.getByRole('link', { name: `View email to ${nia.name}` }),
    /^Your login for /,
    'Choose a password',
  );
  const theirs = await device(browser, phone);
  await choosePassword(theirs, invite, nia.name, PASSWORD.tenant);
  await expect(theirs).toHaveURL(/\/home$/);

  // Another email on file changes nothing about the login until the manager says so.
  const moved = address('nia-moved');
  await client.tenant.update({ where: { id: nia.id }, data: { email: moved } });
  await page.reload();
  await expect(login).toContainText('Active');
  await expect(login).toContainText(nia.email);
  await login.getByRole('button', { name: `Invite ${moved}` }).click();
  const asked = page.getByRole('dialog', { name: `Invite ${moved}?` });
  await expect(asked).toContainText(`${nia.email} stops working.`);
  await asked.getByRole('button', { name: 'Send invite' }).click();
  await expect(asked).toBeHidden();
  await expect(login).toContainText('Invited');
  await expect(login).toContainText(moved);

  // Whoever was signed in with the old one is out, and its password is no good any more.
  await theirs.goto('/home');
  await expect(theirs).toHaveURL(/\/sign-in/);
  await theirs.getByLabel('Email address').fill(nia.email);
  await theirs.getByLabel('Password', { exact: true }).fill(PASSWORD.tenant);
  await theirs.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(theirs.getByRole('alert').filter({ hasText: /\S/ }).first()).toBeVisible();
  await expect(theirs).toHaveURL(/\/sign-in/);
  await theirs.goto(invite);
  await expect(theirs.getByRole('heading', { name: 'This link no longer works' })).toBeVisible();
  await seen(theirs);
  await theirs.context().close();
  expect(await client.user.count({ where: { organizationId, role: 'TENANT' } })).toBe(2);
});

test('an owner is added, given a property and invited, and starts over with a new email', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const { home, manager, address } = await office();
  const { owner: olive, property } = home;
  await client.property.update({ where: { id: property.id }, data: { ownerId: null } });
  const zoe = { name: 'Zoe Marsh', email: address('zoe') };
  await signInTo(page, '/tenants', manager.email, PASSWORD.manager);
  await page.getByRole('button', { name: /^Account menu/ }).click();
  await page.getByRole('link', { name: 'Owners', exact: true }).click();
  const row = (name: string) => page.getByRole('row').filter({ hasText: name });
  await expect(row(olive.name)).toContainText('No login');

  await page.getByRole('link', { name: 'Add owner' }).click();
  const added = page.getByRole('dialog', { name: 'New owner' });
  await added.getByLabel('Name').fill(zoe.name);
  await added.getByLabel('Email').fill(olive.email);
  await added.getByRole('button', { name: 'Add owner' }).click();
  await expect(added.getByText(`${olive.name} already uses this email.`)).toBeVisible();
  await expect(added.getByLabel('Email')).toBeFocused();
  await seen(page);
  await added.getByLabel('Email').fill(zoe.email);
  await added.getByRole('button', { name: 'Add owner' }).click();
  await expect(added).toBeHidden();
  await expect(page).toHaveURL(/\/owners$/);
  await expect(row(zoe.name)).toContainText('No login');

  await page.goto(`/properties/${property.id}`);
  await page.getByRole('button', { name: 'Choose an owner' }).click();
  const choices = page.getByRole('dialog', { name: 'Choose an owner' });
  await expect(choices).toBeVisible();
  await seen(page);
  await choices.getByRole('button', { name: new RegExp(`^${zoe.name}`) }).click();
  await expect(choices).toBeHidden();
  await expect(page.getByText(zoe.name, { exact: true })).toBeVisible();

  await page.goto('/owners');
  await expect(row(zoe.name).getByRole('link', { name: property.name })).toBeVisible();
  await row(zoe.name)
    .getByRole('button', { name: `Send invite to ${zoe.name}` })
    .click();
  await expect(row(zoe.name)).toContainText('Invited');
  for (const size of [phone, desktop]) {
    await page.setViewportSize(size);
    await seen(page);
    await fits(page);
  }
  const invite = await openEmail(
    client,
    row(zoe.name).getByRole('link', { name: `View email to ${zoe.name}` }),
    `Your login for ${property.name}`,
    'Choose a password',
  );
  const theirs = await device(browser, phone);
  await choosePassword(theirs, invite, zoe.name, PASSWORD.owner);
  await expect(theirs).toHaveURL(/\/sign$/);

  // A new number changes nothing about how they sign in.
  await page.reload();
  await expect(row(zoe.name)).toContainText('Active');
  const edited = page.getByRole('dialog', { name: 'Edit owner' });
  const edit = (name: string) => page.getByRole('button', { name: `Edit ${name}` }).click();
  await edit(zoe.name);
  await expect(edited.getByRole('button', { name: 'Remove' })).toHaveCount(0);
  await edited.getByLabel('Phone').fill('512-555-0142');
  await edited.getByRole('button', { name: 'Save' }).click();
  await expect(edited).toBeHidden();
  await expect(row(zoe.name)).toContainText('512-555-0142');
  await theirs.reload();
  await expect(theirs).toHaveURL(/\/sign$/);

  // A new email does, and the page says so before it is saved.
  await edit(zoe.name);
  await edited.getByLabel('Email').fill(address('zoe-moved'));
  await expect(edited).toContainText(`${zoe.email} stops working.`);
  await edited.getByRole('button', { name: 'Save' }).click();
  await expect(edited).toBeHidden();
  await expect(row(zoe.name)).toContainText('No login');
  await theirs.goto('/sign');
  await expect(theirs).toHaveURL(/\/sign-in/);
  await theirs.context().close();

  await edit(olive.name);
  await edited.getByRole('button', { name: 'Remove' }).click();
  await page
    .getByRole('dialog', { name: `Remove ${olive.name}?` })
    .getByRole('button', { name: 'Remove' })
    .click();
  await expect(row(olive.name)).toHaveCount(0);
  await expect(row(zoe.name)).toHaveCount(1);
});

test('an owner’s login is turned off, and an invite withdrawn', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { home, manager } = await office();
  const { owner: olive, property, organizationId } = home;
  await signInTo(page, '/owners', manager.email, PASSWORD.manager);
  const row = page.getByRole('row').filter({ hasText: olive.name });
  const edited = page.getByRole('dialog', { name: 'Edit owner' });
  const invite = async () => {
    await row.getByRole('button', { name: `Send invite to ${olive.name}` }).click();
    await expect(row).toContainText('Invited');
    return openEmail(
      client,
      row.getByRole('link', { name: `View email to ${olive.name}` }),
      `Your login for ${property.name}`,
      'Choose a password',
    );
  };
  /** Ends it from the owner's dialog, which is looked at on both devices first. */
  const end = async (label: string, title: string, confirm: string, said: string) => {
    await page.getByRole('button', { name: `Edit ${olive.name}` }).click();
    for (const size of [phone, desktop]) {
      await page.setViewportSize(size);
      await seen(page);
      await fits(page);
    }
    await edited.getByRole('button', { name: label }).click();
    const question = page.getByRole('dialog', { name: title });
    await seen(page);
    await question.getByRole('button', { name: confirm, exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: said })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(row).toContainText('No login');
  };

  const first = await invite();
  await end('Withdraw invite', `Withdraw ${olive.name}’s invite?`, 'Withdraw', 'Invite withdrawn');
  const theirs = await device(browser, phone);
  await theirs.goto(first);
  await expect(theirs.getByRole('heading', { name: 'This link no longer works' })).toBeVisible();

  // One a minute.
  await client.emailDelivery.updateMany({
    where: { organizationId },
    data: { sentAt: new Date(Date.now() - 120_000) },
  });
  await page.reload();
  await expect(row).toContainText('No login');
  await choosePassword(theirs, await invite(), olive.name, PASSWORD.owner);
  await expect(theirs).toHaveURL(/\/sign$/);
  await page.reload();
  await expect(row).toContainText('Active');
  await end('Turn off login', `Turn off ${olive.name}’s login?`, 'Turn off', 'Login turned off');
  // They are out at once, and still the owner of the building.
  await theirs.reload();
  await expect(theirs).toHaveURL(/\/sign-in/);
  await theirs.context().close();
  await expect(row.getByRole('link', { name: property.name })).toBeVisible();
});

test('one email and one password open the homes of two landlords', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const email = `nia-${randomUUID()}@example.test`;
  /** A landlord whose tenant is Nia, and the link in the email that invites them. */
  async function invited(name: string) {
    const { home, manager, nia } = await office();
    const { organizationId, property, unit } = home;
    await client.property.update({ where: { id: property.id }, data: { name } });
    await client.tenant.update({ where: { id: nia.id }, data: { email } });
    const lease = await client.lease.create({
      data: {
        organizationId,
        unitId: unit.id,
        startDate: new Date('2026-01-01'),
        endDate: new Date('2070-01-01'),
        monthlyRent: '1500',
        deposit: '0',
        status: 'ACTIVE',
      },
    });
    await client.leaseTenant.create({
      data: { organizationId, leaseId: lease.id, tenantId: nia.id, isPrimary: true },
    });
    const landlord = await device(browser);
    await signInTo(landlord, `/tenants/${nia.id}`, manager.email, PASSWORD.manager);
    const login = landlord.locator('#login');
    await login.getByRole('button', { name: 'Send invite' }).click();
    const link = await openEmail(
      client,
      login.getByRole('link', { name: `View email to ${nia.name}` }),
      /^Your login for /,
      'Choose a password',
    );
    await landlord.context().close();
    return link;
  }
  const [maple, harbor] = [await invited('Maple Court'), await invited('Harbor View')];

  await page.setViewportSize(phone);
  await choosePassword(page, maple, 'Nia Newcomer', PASSWORD.tenant);
  await expect(page).toHaveURL(/\/home$/);
  await page.getByRole('button', { name: /^Account menu/ }).click();
  await expect(page.getByRole('link', { name: 'Switch account' })).toHaveCount(0);

  // The second landlord's link asks for the password they have, not for another.
  await page.goto(harbor);
  await expect(page.getByLabel('Choose a password')).toHaveCount(0);
  const own = page.getByLabel('Your password');
  await seen(page);
  await fits(page);
  await own.fill('not the right one');
  await page.getByRole('button', { name: /^Continue/ }).click();
  await expect(page.getByText('That isn’t the password for this email.')).toBeVisible();
  await expect(own).toBeFocused();
  await own.fill(PASSWORD.tenant);
  await page.getByRole('button', { name: /^Continue/ }).click();
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Harbor View 1');

  await page.getByRole('button', { name: /^Account menu/ }).click();
  await seen(page);
  await page.getByRole('link', { name: 'Switch account' }).click();
  await expect(page.getByRole('heading', { name: 'Choose an account' })).toBeVisible();
  for (const size of [desktop, phone]) {
    await page.setViewportSize(size);
    await seen(page);
    await fits(page);
  }
  await page.getByRole('button', { name: /^Maple Court/ }).click();
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Maple Court 1');

  // Signing in asks which one, and then opens the page they came for.
  await page.context().clearCookies();
  await signInTo(page, '/repairs', email, PASSWORD.tenant);
  await expect(page).toHaveURL(/\/accounts\?next=%2Frepairs$/);
  await page.getByRole('button', { name: /^Harbor View/ }).click();
  await expect(page).toHaveURL(/\/repairs$/);
  // A page for landlords leads back to the choice, which none of theirs fits.
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/accounts\?next=%2Fdashboard$/);
  await page.getByRole('button', { name: /^Maple Court/ }).click();
  await expect(page).toHaveURL(/\/home$/);
});

test('a lease finds who signs for the landlord as it is sent', async ({ page }) => {
  const { home, manager, address } = await office();
  const { organizationId, property } = home;
  await client.property.update({ where: { id: property.id }, data: { ownerId: null } });
  const { leaseId, draft } = await createDraft(client, home);
  expect(draft.lessorName).toBe('Harbor Homes LLC');
  await signInTo(page, `/leases/new?draft=${leaseId}`, manager.email, PASSWORD.manager);
  await ready(page);
  await page.getByRole('button', { name: 'Send to sign' }).click();
  const signers = page.getByRole('list', { name: 'Signers' });
  await expect(signers).toContainText('No owner on this property');
  await signers.getByRole('button', { name: 'Choose an owner' }).click();
  await page.getByRole('button', { name: 'New owner' }).click();
  const added = page.getByRole('dialog', { name: 'New owner' });
  const zoe = address('zoe');
  await added.getByLabel('Name').fill('Zoe Marsh');
  await added.getByLabel('Email').fill(zoe);
  await added.getByLabel('Email').press('Enter');
  await expect(added).toHaveCount(0);
  // What was entered is nobody else's business: it never becomes part of an address.
  await expect(page).toHaveURL(new RegExp(`/leases/new\\?draft=${leaseId}`));
  await expect(signers).toContainText(`Landlord · ${zoe}`);
  await seen(page);
  await sent(page);
  expect(
    await client.leaseAgreementParty.findFirst({ where: { organizationId, role: 'OWNER' } }),
  ).toMatchObject({ expectedName: 'Zoe Marsh', expectedEmail: zoe });
});

test('a manager sees whether email works', async ({ page }) => {
  const { manager } = await office();
  await signInTo(page, '/integrations', manager.email, PASSWORD.manager);
  const channels = page.getByRole('region', { name: 'Email and texts' });
  await channels.getByRole('button', { name: 'Send test email' }).click();
  const link = await openEmail(
    client,
    channels.getByRole('link', { name: 'View email to you' }),
    'Test email from RocketRental',
    'Open RocketRental',
  );
  expect(link).toBe(new URL(page.url()).origin);
});
