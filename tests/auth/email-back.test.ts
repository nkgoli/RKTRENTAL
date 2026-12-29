import { describe, expect, it } from 'vitest';
import {
  changeTo,
  createBackToken,
  openChange,
  takesBack,
  type EmailChange,
} from '@/lib/auth/email-back';

const secret = 'test-recovery-secret-long-enough-for-signing';
const WEEK = 7 * 24 * 60 * 60_000;
const now = Date.UTC(2026, 11, 29, 12);
const change: EmailChange = { before: 'jordan@mills.example', at: now, to: 'jordan@new.example' };
const jordan = {
  ...{ id: 'jordan', organizationId: 'mills-homes' },
  ...{ email: change.to, emailChange: change },
};

describe('the way back to an email', () => {
  it('is open for a week, while the login still has the new one', () => {
    expect(openChange(jordan, now + WEEK - 1)).toEqual(change);
    expect(openChange(jordan, now + WEEK)).toBeNull();
    expect(openChange({ ...jordan, email: 'casey@mills.example' }, now)).toBeNull();
    for (const emailChange of [null, undefined])
      expect(openChange({ email: change.to, emailChange }, now)).toBeNull();
  });

  it('leads to where a week began', () => {
    const last = 'jordan@last.example';
    expect(changeTo({ email: change.before }, change.to, now)).toEqual(change);
    expect(changeTo(jordan, last, now + WEEK - 1)).toEqual({ ...change, to: last });
    expect(changeTo(jordan, last, now + WEEK)).toEqual({
      ...{ before: change.to, at: now + WEEK, to: last },
    });
    expect(changeTo(jordan, 'Jordan@Mills.example', now + 1)).toBeNull();
  });

  it('is a link for one change of one login', () => {
    const token = createBackToken(jordan, change, { now, secret });
    const opens = (over: object = {}) =>
      takesBack(token, { ...jordan, ...over }, { now: now + 1, secret });
    expect(opens()).toBe(change.before);
    for (const over of [
      { id: 'casey' },
      { organizationId: 'elsewhere' },
      { email: 'casey@mills.example' },
      { emailChange: null },
      { emailChange: { ...change, at: now + 1 } },
      { emailChange: { ...change, before: 'casey@mills.example' } },
    ])
      expect(opens(over), JSON.stringify(over)).toBeNull();
  });
});
