import type { PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';
import { connect } from '@/lib/db/connect';
import { sendLeftRuleMails } from '@/lib/rules/news';
import { mailServer, ORIGIN, ruleLandlord, type RuleLandlord } from './rule-landlord';
import { keepsGoing, rolledBack } from './rolled-back';

const now = new Date('2026-12-28T17:00:00Z');
const DAY = 24 * 60;
const everybody = ['Alex', 'Dana', 'Kim', 'Sam'];
const all = (subject: string, who = everybody) => who.map((name) => `${name}: ${subject}`);

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('emails about house rules', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());
  const check = (title: string, run: (o: RuleLandlord, client: PrismaClient) => Promise<void>) =>
    it(title, () =>
      rolledBack(prisma, async (transaction) => {
        const client = keepsGoing(transaction);
        await run(await ruleLandlord(client, now), client);
      }),
    );

  /** On its way to all of them, and not said to anybody. */
  const soon = { mail: 'soon', missed: '', again: false, ever: true };
  const quiet = { mail: 'none', missed: '', again: true, ever: true };

  check('go to everybody a rule counts for, a minute later and once', async (o) => {
    const { id } = await o.add({
      text: 'No loud music after 10 PM.\n\nThis goes for parties too.',
    });
    expect(await o.told(id)).toEqual(soon);
    // It can still be undone.
    expect(await o.round(0.5)).toEqual([]);
    expect(await o.round(2)).toEqual(all('New house rule: Quiet hours'));
    const [{ body, senderName, replyTo }] = o.mail.send.mock.calls[0];
    expect(senderName).toBe('Harbor Homes');
    expect(replyTo).toBe(o.jordan.email);
    expect(body).toBe(
      [
        'Hello Alex Rivera,',
        'No loud music after 10 PM.',
        'This goes for parties too.',
        'Applies to: All homes\nFrom: January 27, 2027',
        `Read rule:\n${ORIGIN}/lease#rule-${id}`,
        'Harbor Homes',
        'To stop these emails, turn off Email notices in your account menu.',
      ].join('\n\n'),
    );
    expect(await o.round(3)).toEqual([]);
    expect(await o.told(id, 3)).toEqual({
      mail: { state: 'sent', at: expect.any(String), id: expect.any(String) },
      missed: '',
      again: false,
      ever: true,
    });
  });

  check('are answered by the company once it has an address', async (o, client) => {
    const office = 'office@harbor.example';
    await client.organization.update({
      where: { id: o.organizationId },
      data: { email: office },
    });
    await o.add();
    await o.round(2);
    expect(o.mail.send.mock.calls.map(([{ replyTo }]) => replyTo)).toEqual(
      everybody.map(() => office),
    );
  });

  check('go to a building, or to one home', async (o) => {
    await o.add({ place: o.places.maple, title: 'Trash' });
    await o.add({ place: o.places.shared, title: 'Dog' });
    expect(await o.round(2)).toEqual([
      'Alex: New house rule: Trash',
      'Dana: New house rule: Dog',
      'Dana: New house rule: Trash',
      'Kim: New house rule: Dog',
      'Kim: New house rule: Trash',
    ]);
    const said = (subject: string) =>
      o.mail.send.mock.calls.find(([mail]) => mail.subject.endsWith(subject))![0].body;
    expect(said('Trash')).toContain('Applies to: Maple Court\n');
    expect(said('Dog')).toContain('Applies to: Maple Court 102\n');
  });

  check('are not sent for a rule that nobody is to be told of', async (o) => {
    const { id, told } = await o.add({ tell: false });
    expect(told).toBe(false);
    expect(await o.round(2)).toEqual([]);
    expect(await o.told(id, 2)).toEqual({ ...quiet, ever: false });
    // Until somebody says so.
    await o.tell(id, 10);
    expect(await o.told(id, 10)).toEqual(soon);
    expect(await o.round(12)).toEqual(all('New house rule: Quiet hours'));
    // Gone again before anybody has heard of it.
    const other = await o.add({ title: 'Trash', tell: false }, 20);
    expect(await o.remove(other.id, 25)).toEqual({ told: false });
    expect(await o.round(27)).toEqual([]);
  });

  check('are missing once the next round is over', async (o) => {
    const { id } = await o.add();
    expect(await o.told(id, 119)).toEqual(soon);
    const missed = 'Alex Rivera, Dana Das, and 2 others';
    expect(await o.told(id, 121)).toEqual({ ...quiet, missed });
  });

  check('say when it has changed', async (o) => {
    const { id } = await o.add();
    await o.round(2);
    // Nothing is different, so there is nothing to say.
    expect(await o.save(id, {}, 5)).toEqual({ id, told: false });
    expect(await o.round(7)).toEqual([]);
    expect(await o.save(id, { text: 'No loud music after 11 PM.' }, 10)).toEqual({
      id,
      told: true,
    });
    expect(await o.told(id, 11)).toEqual(soon);
    expect(await o.round(12)).toEqual(all('House rule changed: Quiet hours'));
    expect(o.mail.send.mock.calls[0][0].body).toContain('No loud music after 11 PM.');
    expect(await o.round(13)).toEqual([]);

    // Changed quietly, and told of later.
    await o.save(id, { text: 'No loud music after midnight.', tell: false }, 20);
    expect(await o.round(22)).toEqual([]);
    expect(await o.told(id, 22)).toEqual(quiet);
    await o.tell(id, 30);
    expect(await o.round(32)).toEqual(all('House rule changed: Quiet hours'));
  });

  check('say what counts in the end when it was changed at once', async (o) => {
    const { id } = await o.add({ text: 'No lound music.' });
    await o.save(id, { text: 'No loud music.' }, 0.5);
    expect(await o.round(1.2)).toEqual([]);
    expect(await o.round(2)).toEqual(all('New house rule: Quiet hours'));
    expect(o.mail.send.mock.calls[0][0].body).toContain('No loud music.');
  });

  check('say when it is gone, to whoever knew of it', async (o) => {
    const { id } = await o.add({ place: o.places.maple });
    await o.round(2);
    expect(await o.remove(id, 10)).toEqual({ told: true });
    expect(await o.round(12)).toEqual(
      all('House rule removed: Quiet hours', ['Alex', 'Dana', 'Kim']),
    );
    expect(o.mail.send.mock.calls[0][0].body).toContain('This rule no longer applies.');
    expect(await o.round(13)).toEqual([]);

    // It counts again, and they have heard that it doesn't.
    expect(await o.putBack(id, 20)).toEqual({ told: true });
    expect(await o.round(22)).toEqual(all('New house rule: Quiet hours', ['Alex', 'Dana', 'Kim']));
    expect(await o.round(23)).toEqual([]);
    await o.remove(id, 30);
    expect(await o.round(32)).toEqual(
      all('House rule removed: Quiet hours', ['Alex', 'Dana', 'Kim']),
    );
  });

  check('stay out when it was undone in time', async (o) => {
    const { id } = await o.add();
    await o.remove(id, 0.5);
    expect(await o.round(2)).toEqual([]);

    // Taken away and put back within the minute: they know it already.
    const other = await o.add({ title: 'Trash' }, 5);
    await o.round(7);
    await o.remove(other.id, 10);
    expect(await o.putBack(other.id, 10.5)).toEqual({ told: false });
    expect(await o.round(12)).toEqual([]);
  });

  check('stay out when somebody removes it quietly', async (o) => {
    const { id } = await o.add();
    await o.round(2);
    expect(await o.remove(id, 10, false)).toEqual({ told: false });
    expect(await o.round(12)).toEqual([]);
    // One that hasn't gone out yet no longer does.
    const other = await o.add({ title: 'Trash' }, 20);
    await o.remove(other.id, 20.5, false);
    expect(await o.round(22)).toEqual([]);
  });

  check('tell those who have it now, and those who no longer do', async (o) => {
    const { id } = await o.add({ place: o.places.maple });
    await o.round(2);
    await o.save(id, { place: o.places.oak }, 10);
    expect(await o.round(12)).toEqual([
      ...all('House rule removed: Quiet hours', ['Alex', 'Dana', 'Kim']),
      'Sam: New house rule: Quiet hours',
    ]);
    // For all of them, it is the same rule.
    await o.save(id, {}, 20);
    expect(await o.round(22)).toEqual([
      ...all('New house rule: Quiet hours', ['Alex', 'Dana', 'Kim']),
      'Sam: House rule changed: Quiet hours',
    ]);
  });

  check('leave out who came later and has read it before signing', async (o) => {
    const { id } = await o.add();
    await o.round(2);
    const noor = await o.resident('Noor Haddad');
    await o.lives([noor], '2027-01-01', { createdAt: o.after(60) });
    expect(await o.round(70)).toEqual([]);
    // Signed on paper: nobody has shown it to them yet, and nobody is about to.
    for (const at of [70, 180])
      expect(await o.told(id, at)).toMatchObject({
        ...{ mail: { state: 'sent' }, missed: 'Noor Haddad', again: true },
      });
    await o.tell(id, 200);
    expect(await o.round(202)).toEqual(['Noor: House rule: Quiet hours']);
    expect((await o.told(id, 500)).missed).toBe('');

    const lee = await o.resident('Lee Fox');
    const { id: leaseId } = await o.lives([lee], '2027-01-01', { createdAt: o.after(300) });
    await o.signs(lee, leaseId, 400);
    expect((await o.told(id, 500)).missed).toBe('');
    await o.tell(id, 500);
    expect(await o.round(502)).toEqual([]);
    // What it says since then is news to both of them.
    await o.save(id, { text: 'No loud music at all.' }, 600);
    expect(await o.round(602)).toEqual(
      all('House rule changed: Quiet hours', ['Alex', 'Dana', 'Kim', 'Lee', 'Noor', 'Sam']),
    );
  });

  check('reach nobody who has turned them off, or left', async (o, client) => {
    const { alex, kim, sam } = o;
    await client.user.updateMany({
      where: { email: alex.email },
      data: { emailNotificationsEnabled: false },
    });
    await client.tenant.update({ where: { id: kim.id }, data: { email: null, userId: null } });
    await client.lease.updateMany({
      where: { tenants: { some: { tenantId: sam.id } } },
      data: { status: 'ENDED', moveOutDate: new Date('2026-12-01') },
    });
    const { id } = await o.add();
    expect(await o.told(id)).toEqual({ ...soon, missed: 'Alex Rivera and Kim Lee' });
    expect(await o.round(2)).toEqual(['Dana: New house rule: Quiet hours']);
    expect(await o.told(id, 180)).toMatchObject({
      mail: { state: 'sent' },
      missed: 'Alex Rivera and Kim Lee',
    });
  });

  check('come without a link for somebody without a login', async (o, client) => {
    await client.user.updateMany({
      where: { email: o.sam.email },
      data: { passwordHash: null },
    });
    const file = { name: 'House rules.pdf', type: 'application/pdf', body: PDF };
    await o.add({ place: o.places.away, files: [file], text: '' });
    expect(await o.round(2)).toEqual(['Sam: New house rule: Quiet hours']);
    expect(o.mail.send.mock.calls[0][0].body).toBe(
      [
        'Hello Sam Castillo,',
        'Applies to: Oak Row 1\nFrom: January 27, 2027\nFile: House rules.pdf',
        'To get the file, reply to this email.',
        'Harbor Homes',
      ].join('\n\n'),
    );
  });

  check('name the lease for somebody with two homes', async (o) => {
    await o.lives([o.sam], '2026-10-01');
    const { id } = await o.add({ place: o.places.away });
    await o.round(2);
    expect(o.mail.send.mock.calls[0][0].body).toContain(
      `${ORIGIN}/lease?lease=${o.away.id}#rule-${id}`,
    );
  });

  check('are tried again when the mail server was down', async (o) => {
    const { id } = await o.add({ place: o.places.away });
    o.mail.send.mockResolvedValueOnce({ status: 'FAILED', errorCode: 'SMTP_UNREACHABLE' });
    await o.round(2);
    expect(await o.told(id, 3)).toMatchObject({
      mail: { state: 'failed' },
      missed: 'Sam Castillo',
    });
    await o.tell(id, 50);
    expect(await o.told(id, 50)).toEqual(soon);
    expect(await o.round(60)).toEqual(['Sam: New house rule: Quiet hours']);
    expect(await o.told(id, 61)).toMatchObject({ mail: { state: 'sent' }, missed: '' });
    // One that failed has told nobody, so there is nothing to take back.
    const other = await o.add({ place: o.places.away, title: 'Trash' }, 100);
    o.mail.send.mockResolvedValueOnce({ status: 'FAILED', errorCode: 'SMTP_RECIPIENT' });
    await o.round(102);
    // Nor does it help to try the same address again.
    expect(await o.told(other.id, 103)).toMatchObject({
      ...{ mail: { state: 'failed' }, missed: 'Sam Castillo', again: false },
    });
    await o.remove(other.id, 110);
    expect(await o.round(112)).toEqual([]);
  });

  check('are no news after three days', async (o) => {
    await o.add();
    expect(await o.round(4 * DAY)).toEqual([]);
  });

  check('leave with the hourly round where they were left over', async (o, client) => {
    const { id } = await o.add({ place: o.places.away });
    await sendLeftRuleMails({ client, now: o.after(70), env: { ROCKETRENTAL_SANDBOX: 'true' } });
    const rows = await client.emailDelivery.findMany({
      where: { organizationId: o.organizationId },
    });
    expect(rows.map(({ eventKey, kind, recipient }) => [eventKey, kind, recipient])).toEqual([
      [`rule:${id}:1`, 'RULE', o.sam.email],
    ]);
    // A sandbox keeps them: that counts as said while it is one.
    const sandbox = mailServer('sandbox');
    expect(await o.round(80, sandbox)).toEqual([]);
    expect(await o.round(90)).toEqual(['Sam: New house rule: Quiet hours']);
  });
});

const PDF = new TextEncoder().encode('%PDF-1.4\n%%EOF\n');
