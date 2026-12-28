import { firstName } from '@/lib/homes/look';
import { textTo } from '@/lib/phone';

/** How a tenant can be reminded of rent, as a switch shows it. Safe in the browser. */

export type Way = {
  on: boolean;
  /** The address or the number it goes to. */
  to?: string;
  /** Or why it goes nowhere. */
  why?: string;
  /** Nobody can turn it on as things are. */
  disabled?: boolean;
};
type Tenant = {
  name: string;
  email: string | null;
  phone: string | null;
  emailRemindersEnabled: boolean;
  smsRemindersEnabled: boolean;
  user: { email: string; phone: string | null; emailNotificationsEnabled: boolean } | null;
};
/** `unavailable`: nothing can be sent this way, because it isn't set up. */
type Channel = { mode: string };

function byEmail({ name, email, user, emailRemindersEnabled: on }: Tenant): Way {
  const to = email || user?.email;
  if (!to) return { on: false, why: 'no email on file', disabled: true };
  // They can say no to all emails themselves, and that stands.
  if (user?.emailNotificationsEnabled === false)
    return { on: false, why: `turned off by ${firstName(name)}`, disabled: true };
  return { on, to };
}

function byText({ phone, user, smsRemindersEnabled: on }: Tenant): Way {
  const number = phone || user?.phone;
  if (number && textTo(number)) return { on, to: number };
  return { on, why: number ? `${number} can’t get texts` : 'no phone on file', disabled: !on };
}

/** What isn't set up needs no switch, unless it is on: texts would go out as soon as it is. */
export function reminderWays(
  tenant: Tenant,
  channels: { EMAIL: Channel; SMS: Channel },
): { email: Way | null; text: Way | null } {
  const text = byText(tenant);
  return {
    email: channels.EMAIL.mode === 'unavailable' ? null : byEmail(tenant),
    text: channels.SMS.mode === 'unavailable' && !text.on ? null : text,
  };
}
