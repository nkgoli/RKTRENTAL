import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { expect, type Page } from '@playwright/test';
import { hashPassword } from '../../src/lib/auth/password';
import { createLandlord } from '../db/landlord';

/** A landlord with one lease, for what a browser shows of late fees, online payments and autopay. */

export const PASSWORD = 'MorganDemo#2026';
export const DAY = 86_400_000;
export const today = new Date(new Date().toISOString().slice(0, 10));
export const day = (away: number) => new Date(today.getTime() + away * DAY);
/** The first of these days that every month has: rent is due on it. */
export const dueOn = (...days: number[]) => days.map(day).find((date) => date.getUTCDate() <= 28)!;

/** The lease began that day: $1,850 a month, and $75 more after three days. */
export async function rented(client: PrismaClient, due: Date) {
  const { organizationId, tenant, lease, post } = await createLandlord(client, new Date());
  const person = async (name: string, role: 'MANAGER' | 'TENANT') =>
    client.user.create({
      data: {
        organizationId,
        name,
        role,
        email: `${role.toLowerCase()}-${randomUUID()}@example.test`,
        passwordHash: await hashPassword(PASSWORD),
      },
    });
  const [{ email: manager }, account] = [
    await person('Morgan Manager', 'MANAGER'),
    await person('Tess Tenant', 'TENANT'),
  ];
  const tenantId = await tenant(account.name);
  await client.tenant.update({
    where: { id: tenantId },
    data: { userId: account.id, email: account.email },
  });
  const { id: leaseId, unitId } = await lease({
    tenantId,
    term: 'FIXED',
    startDate: due,
    endDate: new Date(due.getTime() + 364 * DAY),
    rentDueDay: due.getUTCDate(),
    graceDays: 3,
  });
  // The rent was on the ledger on its day.
  if (due <= today) await post(due);
  return { organizationId, leaseId, unitId, tenantId, manager, tenant: account.email };
}

/** Automatic late fees are on for every lease, for rent that turned late after this. */
export const since = (client: PrismaClient, organizationId: string, lateFeesFrom: Date) =>
  client.organization.update({ where: { id: organizationId }, data: { lateFeesFrom } });

/** What the server does by itself every hour. */
export async function round(page: Page) {
  const answer = await page.evaluate(
    async () => (await fetch('/api/notifications/run', { method: 'POST' })).status,
  );
  expect(answer).toBe(200);
}
