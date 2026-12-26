import { createHmac, randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/webhooks/[provider]/route';
import { sandboxReport } from '@/lib/providers/mock';
import { createLandlord, d } from './landlord';

const secret = 'webhook-test-secret';

/** Messages from the practice payment and screening provider, through the address they are sent to. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('provider messages', () => {
  const client = new PrismaClient();
  const id = randomUUID();
  let organizationId: string;
  let applicationId: string;
  const reference = { payment: `payment-${id}`, report: `report-${id}` };
  // What the provider said about itself when the report was ordered.
  const itself = sandboxReport(d('2026-12-20'));

  beforeAll(async () => {
    const landlord = await createLandlord(client, d('2026-12-20'));
    organizationId = landlord.organizationId;
    const lease = await landlord.lease({ eSignStatus: 'NOT_SENT' });
    await client.payment.create({
      data: {
        organizationId,
        leaseId: lease.id,
        amount: 1650,
        status: 'PENDING',
        providerReference: reference.payment,
      },
    });
    for (const [kind, provider] of [
      ['PAYMENTS', 'mock'],
      ['SCREENING', 'transunion'],
    ] as const)
      await client.providerConnection.create({
        data: { organizationId, kind, provider, status: 'CONNECTED' },
      });
    const application = await client.application.create({
      data: {
        organizationId,
        unitId: await landlord.home(),
        applicantName: 'Marcus Bell',
        applicantEmail: 'marcus@example.test',
        status: 'SCREENING',
      },
    });
    applicationId = application.id;
    await client.screeningReport.create({
      data: {
        organizationId,
        applicationId,
        provider: 'transunion',
        providerReference: reference.report,
        status: 'pending',
        summary: itself,
      },
    });
  });
  beforeEach(() => vi.stubEnv('MOCK_WEBHOOK_SECRET', secret));
  afterEach(() => vi.unstubAllEnvs());
  afterAll(async () => {
    await client.organization.delete({ where: { id: organizationId } });
    await client.$disconnect();
  });

  const send = (message: Record<string, unknown>, key = secret) => {
    const body = JSON.stringify({ organizationId, ...message });
    const at = Math.floor(Date.now() / 1000);
    const signature = createHmac('sha256', key).update(`${at}.${body}`).digest('hex');
    return POST(
      new Request('http://localhost/api/webhooks/mock', {
        method: 'POST',
        body,
        headers: { 'x-mock-signature': `t=${at},v1=${signature}` },
      }),
      { params: Promise.resolve({ provider: 'mock' }) },
    );
  };
  const paid = {
    id: `paid-${id}`,
    type: 'payment.succeeded',
    data: { providerReference: reference.payment },
  };
  const screened = (providerReference: string) => ({
    id: `screened-${providerReference}`,
    type: 'screening.report.completed',
    data: {
      applicationId,
      provider: 'transunion',
      providerReference,
      status: 'complete',
      creditScore: 718,
      background: 'clear',
      eviction: 'clear',
    },
  });
  const payment = () =>
    client.payment.findUniqueOrThrow({ where: { providerReference: reference.payment } });

  it('turns away a message that is not signed by the provider, and all of them in production', async () => {
    expect((await send(paid, 'somebody-else')).status).toBe(400);
    vi.stubEnv('NODE_ENV', 'production');
    expect((await send(paid)).status).toBe(404);
    expect((await payment()).status).toBe('PENDING');
  });

  it('settles a payment once, however often the message comes', async () => {
    expect(await (await send(paid)).json()).toEqual({ received: true, duplicate: false });
    const { status, paidAt } = await payment();
    expect(status).toBe('SUCCEEDED');
    const again = await send(paid);
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ duplicate: true });
    expect((await payment()).paidAt).toEqual(paidAt);
  });

  it('completes a screening report and moves the application on', async () => {
    expect((await send(screened(reference.report))).status).toBe(200);
    expect(
      await client.screeningReport.findFirstOrThrow({ where: { applicationId } }),
    ).toMatchObject({
      status: 'complete',
      summary: { creditScore: 718, background: 'clear', eviction: 'clear', ...itself },
    });
    expect(
      await client.application.findUniqueOrThrow({ where: { id: applicationId } }),
    ).toMatchObject({ status: 'REVIEW' });
  });

  it('notes a message it cannot use, and takes it again when it is sent again', async () => {
    const lost = screened(`missing-${id}`);
    expect((await send(lost)).status).toBe(500);
    const connection = await client.providerConnection.findFirstOrThrow({
      where: { organizationId, kind: 'SCREENING' },
    });
    expect(connection.settings).toMatchObject({ health: { lastWebhookStatus: 'failed' } });
    expect(await client.webhookEvent.count({ where: { externalEventId: lost.id } })).toBe(0);
    expect((await send(lost)).status).toBe(500);
  });
});
