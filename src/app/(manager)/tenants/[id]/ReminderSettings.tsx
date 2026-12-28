'use client';

import { setRemindersAction } from '@/app/(manager)/notifications/actions';
import { SettingList } from '@/components/settings/Settings';
import { SwitchSetting } from '@/components/settings/SwitchSetting';
import type { Way } from '@/lib/tenants/reminders';

const said = (way: string) => (on: boolean) => `Rent reminders by ${way} are ${on ? 'on' : 'off'}`;

/** How a tenant is reminded of rent. What isn't set up is left out. */
export function ReminderSettings({
  tenantId,
  who,
  email,
  text,
}: {
  tenantId: string;
  /** Their first name. */
  who: string;
  email: Way | null;
  text: Way | null;
}) {
  return (
    <SettingList label="Rent reminders">
      {email && (
        <SwitchSetting
          icon="letter"
          mark="way"
          name="Rent reminders by email"
          when={email.to ?? email.why}
          exact={Boolean(email.to)}
          on={email.on}
          disabled={email.disabled}
          save={(on) => setRemindersAction(tenantId, 'EMAIL', on)}
          said={said('email')}
        />
      )}
      {text && (
        <SwitchSetting
          icon="mail"
          mark="way"
          name="Rent reminders by text"
          when={text.to ?? text.why}
          on={text.on}
          disabled={text.disabled}
          save={(on) => setRemindersAction(tenantId, 'SMS', on)}
          said={said('text')}
          ask={{
            before: true,
            title: `Text ${who} about rent?`,
            description: `Only if ${who} agreed to get texts. They can reply STOP at any time.`,
            confirmLabel: `${who} agreed`,
            tone: 'primary',
          }}
        />
      )}
    </SettingList>
  );
}
