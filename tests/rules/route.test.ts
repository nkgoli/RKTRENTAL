import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  channel: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
  putBack: vi.fn(),
  tell: vi.fn(),
  told: vi.fn(),
  page: vi.fn(),
  lease: vi.fn(),
  notice: vi.fn(),
}));
vi.mock('@/lib/auth/server-session', () => ({ getSession: mocks.session }));
vi.mock('@/lib/auth/access', () => ({ requireArea: mocks.session }));
vi.mock('@/lib/mail/channel', () => ({ sessionChannel: mocks.channel }));
vi.mock('@/lib/rules/news', () => ({ ruleSaved: mocks.told }));
vi.mock('@/lib/rules/notice', () => ({ ruleNotice: mocks.notice }));
vi.mock('@/lib/rules/load', () => ({ loadRules: mocks.page, loadLeaseRules: mocks.lease }));
vi.mock('@/lib/rules/store', async (actual) => ({
  RuleError: (await actual<typeof import('@/lib/rules/store')>()).RuleError,
  saveRule: mocks.save,
  removeRule: mocks.remove,
  putBackRule: mocks.putBack,
  tellRule: mocks.tell,
}));
import {
  loadLeaseRulesAction,
  loadRulesAction,
  putBackRuleAction,
  removeRuleAction,
  tellRuleAction,
} from '@/app/(manager)/leases/rules/actions';
import { GET } from '@/app/(manager)/leases/rules/[id]/print/route';
import { POST } from '@/app/api/house-rules/route';
import { RuleError } from '@/lib/rules/store';

const manager = { organizationId: 'org', subjectId: 'jordan', name: 'Jordan', role: 'MANAGER' };
const JORDAN = { organizationId: 'org', side: 'LANDLORD', id: 'jordan', name: 'Jordan' };
const errors = vi.spyOn(console, 'error');

beforeEach(() => {
  vi.resetAllMocks();
  errors.mockImplementation(() => {});
  mocks.session.mockResolvedValue(manager);
  mocks.channel.mockResolvedValue({ mode: 'sandbox' });
  mocks.save.mockResolvedValue({ id: 'quiet', told: true });
  mocks.remove.mockResolvedValue({ told: true });
  mocks.putBack.mockResolvedValue({ told: true });
});

describe('saving a rule', () => {
  const written = {
    title: 'Quiet hours',
    text: 'No loud music.',
    place: 'building:maple',
    startsOn: '2027-01-27',
    tell: 'on',
    key: 'a-key-made-up-for-it',
  };
  const post = (fields: Record<string, string | (string | File)[]>) => {
    const body = new FormData();
    for (const [name, value] of Object.entries(fields))
      for (const one of Array.isArray(value) ? value : [value]) body.append(name, one);
    return POST(new Request('http://localhost/api/house-rules', { method: 'POST', body }));
  };
  const pdf = (name = 'Rules.pdf', size = 3) =>
    new File([new Uint8Array(size)], name, { type: 'application/pdf' });

  it('is for whoever writes leases', async () => {
    for (const [session, status] of [
      [null, 401],
      [{ ...manager, role: 'OWNER' }, 403],
      [{ ...manager, role: 'HELPER', areas: ['REPAIRS', 'MONEY'] }, 403],
      [{ ...manager, role: 'TENANT', tenantId: 'alex' }, 403],
    ] as const) {
      mocks.session.mockResolvedValue(session);
      const response = await post(written);
      expect(response.status).toBe(status);
      expect((await response.json()).message).toMatch(/\.$/);
    }
    expect(mocks.save).not.toHaveBeenCalled();
    mocks.session.mockResolvedValue({ ...manager, role: 'HELPER', areas: ['LEASING'] });
    expect((await post(written)).status).toBe(200);
  });

  it('hands over what was written, and lets tenants know', async () => {
    const response = await post({
      ...written,
      // An empty choice of files is sent as a file without a name.
      file: [pdf(), new File([], '')],
    });
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ saved: true, id: 'quiet', told: true });
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith(
      JORDAN,
      null,
      {
        title: 'Quiet hours',
        text: 'No loud music.',
        where: { propertyId: 'maple', leaseId: null },
        startsOn: new Date('2027-01-27'),
        keep: [],
        tell: true,
      },
      {
        files: [{ name: 'Rules.pdf', type: 'application/pdf', body: new Uint8Array(3) }],
        key: 'a-key-made-up-for-it',
      },
    );
    expect(mocks.told).toHaveBeenCalledExactlyOnceWith(manager, 'quiet');
  });

  it('changes the one it names', async () => {
    mocks.save.mockResolvedValue({ id: 'quiet', told: false });
    await post({ ...written, id: 'quiet', keep: ['one', 'two'], tell: '' });
    const [, id, input] = mocks.save.mock.lastCall!;
    expect([id, input.keep, input.tell]).toEqual(['quiet', ['one', 'two'], false]);
    expect(mocks.told).not.toHaveBeenCalled();
  });

  it('tells nobody where emails can’t go out', async () => {
    mocks.channel.mockResolvedValue({ mode: 'off' });
    await post(written);
    expect(mocks.save.mock.lastCall![2].tell).toBe(false);
  });

  it('says what is wrong, field by field', async () => {
    const problems = async (fields: Parameters<typeof post>[0]) =>
      (await (await post({ ...written, ...fields })).json()).problems;
    expect(await problems({ title: ' ', text: '', place: 'here', startsOn: 'soon' })).toEqual({
      title: 'Enter a title.',
      text: 'Write the rule or add a file.',
      place: 'Choose where it applies.',
      startsOn: 'Enter a day.',
    });
    expect(await problems({ title: 'x'.repeat(121), text: 'x'.repeat(10_001) })).toEqual({
      title: 'Use 120 characters or fewer.',
      text: 'Use 10,000 characters or fewer.',
    });
    expect(await problems({ file: [pdf('a.exe')] })).toEqual({
      files: 'Choose a PDF, a Word file or a photo.',
    });
    expect(await problems({ file: Array.from({ length: 6 }, () => pdf()) })).toEqual({
      files: 'A rule can have up to 5 files.',
    });
    for (const startsOn of ['1949-12-31', '2100-01-02', '2027-02-30'])
      expect(await problems({ startsOn })).toEqual({ startsOn: 'Enter a day.' });
    expect(mocks.save).not.toHaveBeenCalled();
    // A file can say all of it.
    expect((await post({ ...written, text: '', file: [pdf()] })).status).toBe(200);
    expect((await post({ ...written, text: '', keep: ['one'] })).status).toBe(200);
  });

  it('says what only the store knows', async () => {
    mocks.save.mockRejectedValueOnce(new RuleError({ files: 'It can’t be read.' }));
    const refused = await post(written);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ problems: { files: 'It can’t be read.' }, message: '' });
    mocks.save.mockRejectedValueOnce(new RuleError({}, 'This rule is gone.'));
    expect(await (await post(written)).json()).toEqual({
      problems: {},
      message: 'This rule is gone.',
    });
    expect(errors).not.toHaveBeenCalled();
    mocks.save.mockRejectedValueOnce(new Error('disk full'));
    const failed = await post(written);
    expect(failed.status).toBe(500);
    expect((await failed.json()).message).toBe('The rule could not be saved. Try again.');
    expect(errors).toHaveBeenCalledOnce();
    expect(mocks.told).not.toHaveBeenCalled();
  });
});

describe('a rule as a notice', () => {
  const print = (id = 'quiet') =>
    GET(new Request(`http://localhost/leases/rules/${id}/print`), {
      params: Promise.resolve({ id }),
    });

  it('has the date of whoever prints it', async () => {
    mocks.session.mockResolvedValue({ ...manager, zone: 'America/Chicago' });
    const body = new TextEncoder().encode('%PDF-1.7');
    mocks.notice.mockResolvedValue({ name: 'House rule Quiet hours.pdf', body });
    const response = await print();
    expect([response.status, await response.text()]).toEqual([200, '%PDF-1.7']);
    expect(response.headers.get('content-disposition')).toMatch(/^inline/);
    expect(mocks.session).toHaveBeenCalledExactlyOnceWith('LEASING');
    expect(mocks.notice).toHaveBeenCalledExactlyOnceWith('org', 'quiet', {
      storage: expect.anything(),
      zone: 'America/Chicago',
    });
  });

  it('is not there for a rule of somebody else', async () => {
    mocks.notice.mockResolvedValue(null);
    await expect(print('theirs')).rejects.toMatchObject({
      digest: expect.stringContaining('404'),
    });
  });
});

describe('what is done with a rule', () => {
  it('is told to tenants where it is to be', async () => {
    expect(await removeRuleAction('quiet', true)).toEqual({ saved: true });
    expect(mocks.remove).toHaveBeenLastCalledWith(manager, 'quiet', { tell: true });
    expect(await putBackRuleAction('quiet')).toEqual({ saved: true });
    expect(mocks.putBack).toHaveBeenLastCalledWith(manager, 'quiet', { live: false });
    expect(await tellRuleAction('quiet')).toEqual({ saved: true });
    expect(mocks.tell).toHaveBeenLastCalledWith(manager, 'quiet');
    expect(mocks.told).toHaveBeenCalledTimes(3);

    mocks.remove.mockResolvedValue({ told: false });
    mocks.putBack.mockResolvedValue({ told: false });
    await removeRuleAction('quiet', false);
    await putBackRuleAction('quiet');
    expect(mocks.told).toHaveBeenCalledTimes(3);
  });

  it('is told to nobody where emails can’t go out', async () => {
    mocks.channel.mockResolvedValue({ mode: 'off' });
    await removeRuleAction('quiet', true);
    expect(mocks.remove).toHaveBeenLastCalledWith(manager, 'quiet', { tell: false });
    expect(await tellRuleAction('quiet')).toEqual({ message: 'Set up email first.' });
    expect(mocks.tell).not.toHaveBeenCalled();
    await loadRulesAction();
    await loadLeaseRulesAction('lease');
    expect(mocks.page).toHaveBeenCalledWith('org', { email: false });
    expect(mocks.lease).toHaveBeenCalledWith('org', 'lease', { email: false });
  });

  it('says why it could not be', async () => {
    for (const [action, store] of [
      [() => removeRuleAction('quiet', true), mocks.remove],
      [() => putBackRuleAction('quiet'), mocks.putBack],
      [() => tellRuleAction('quiet'), mocks.tell],
    ] as const) {
      store.mockRejectedValueOnce(new RuleError({}, 'This rule is gone.'));
      expect(await action()).toEqual({ message: 'This rule is gone.' });
      store.mockRejectedValueOnce(new Error('disk full'));
      expect(await action()).toEqual({ message: 'That could not be done. Try again.' });
    }
    expect(errors).toHaveBeenCalledTimes(3);
  });
});
