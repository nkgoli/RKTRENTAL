import { describe, expect, it } from 'vitest';
import { reminderWays } from '@/lib/tenants/reminders';

type Tenant = Parameters<typeof reminderWays>[0];
const alex: Tenant = {
  ...{ name: 'Alex Rivera', email: 'alex@example.test', phone: '(512) 555-0126' },
  ...{ emailRemindersEnabled: true, smsRemindersEnabled: false, user: null },
};
const login = { email: 'login@example.test', phone: '(512) 555-0199' };
const user = { ...login, emailNotificationsEnabled: true };
const ways = (change: Partial<Tenant> = {}, EMAIL = 'live', SMS = 'live') =>
  reminderWays({ ...alex, ...change }, { EMAIL: { mode: EMAIL }, SMS: { mode: SMS } });

describe('how a tenant can be reminded of rent', () => {
  it('is by email and by text, each to where it goes', () => {
    expect(ways()).toEqual({
      email: { on: true, to: 'alex@example.test' },
      text: { on: false, to: '(512) 555-0126' },
    });
    expect(ways({ emailRemindersEnabled: false, smsRemindersEnabled: true })).toEqual({
      email: { on: false, to: 'alex@example.test' },
      text: { on: true, to: '(512) 555-0126' },
    });
    // What their login has counts where the office has nothing.
    expect(ways({ email: null, phone: '', user })).toEqual({
      email: { on: true, to: 'login@example.test' },
      text: { on: false, to: '(512) 555-0199' },
    });
    expect(ways({ user })).toEqual(ways());
  });

  it('is off, and stays off, without an address or a number', () => {
    expect(ways({ email: null, phone: null })).toEqual({
      email: { on: false, why: 'no email on file', disabled: true },
      text: { on: false, why: 'no phone on file', disabled: true },
    });
    const abroad = '+49 30 123 45';
    expect(ways({ phone: '555-0126' }).text).toEqual({
      on: false,
      why: '555-0126 can’t get texts',
      disabled: true,
    });
    expect(ways({ phone: abroad }).text?.to).toBe(abroad);
    // What is on can be turned off, whatever became of the number.
    expect(ways({ phone: '555-0126', smsRemindersEnabled: true }).text).toEqual({
      on: true,
      why: '555-0126 can’t get texts',
      disabled: false,
    });
  });

  it('leaves it to a tenant who turned emails off', () => {
    const quiet = { ...user, emailNotificationsEnabled: false };
    expect(ways({ user: quiet }).email).toEqual({
      on: false,
      why: 'turned off by Alex',
      disabled: true,
    });
    expect(ways({ user: quiet }).text).toEqual(ways().text);
  });

  it('shows no way that isn’t set up, unless it would begin on its own once it is', () => {
    expect(ways({}, 'unavailable', 'unavailable')).toEqual({ email: null, text: null });
    expect(ways({ smsRemindersEnabled: true }, 'live', 'unavailable').text).toEqual({
      on: true,
      to: '(512) 555-0126',
    });
    expect(ways({}, 'sandbox', 'sandbox')).toEqual(ways());
  });
});
