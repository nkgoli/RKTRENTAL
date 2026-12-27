'use client';

import type { ComponentProps } from 'react';
import { Ask } from '@/app/(manager)/leases/Ask';
import {
  setLeaseLateFeesAction,
  setLeaseOnlineAction,
  stopAutopayAction,
} from '@/app/(manager)/payments/actions';
import { Setting, SettingList } from '@/components/settings/Settings';
import { SwitchSetting } from '@/components/settings/SwitchSetting';
import { autopayStatus, firstName } from '@/lib/homes/look';
import type { Autopay } from '@/lib/homes/types';
import { formatUsd } from '@/lib/ledger/core';
import { listText } from '@/lib/lease-create/format';
import type { LeaseSettings as Settings } from '@/lib/leases/load-settings';
import { BY } from './OnlineSetting';

const MARKS: Record<NonNullable<Autopay['trouble']>, string> = { failed: 'late', paused: 'plain' };
const still = (onItsWay: boolean) => (onItsWay ? ' What is on its way still arrives.' : '');

/** What can be otherwise for one lease than for all the others, and whose rent pays itself. */
export function LeaseSettings({
  leaseId,
  unitId,
  tenants,
  lateFees,
  online,
  autopays,
  onItsWay,
  today,
}: Settings & { today: string }) {
  return (
    <SettingList label="Settings for this lease">
      {lateFees && (
        <SwitchSetting
          icon="money"
          mark="late"
          name="Automatic late fees"
          when={`${formatUsd(lateFees.cents)} ${afterGrace(lateFees.graceDays)}`}
          on={lateFees.on}
          save={(on) => setLeaseLateFeesAction(leaseId, on)}
          said={(on) => `Automatic late fees are ${on ? 'on' : 'off'} for this lease`}
        />
      )}
      {online && (
        <SwitchSetting
          icon="bank"
          mark="paid"
          name="Online payments"
          when={BY[online.takes.join()]}
          on={online.on}
          save={(on) => setLeaseOnlineAction(leaseId, on)}
          said={(on) => `Online payments are ${on ? 'on' : 'off'} for this lease`}
          ask={{
            before: false,
            title: 'Turn off online payments for this lease?',
            description: `${listText(tenants.map(({ name }) => firstName(name)))} can’t pay online any more.${
              autopays.length ? ' Autopay pauses.' : ''
            }${still(onItsWay)}`,
            confirmLabel: 'Turn off',
          }}
        />
      )}
      {autopays.map((autopay) => {
        const tenant = tenants.find(({ id }) => id === autopay.person);
        return (
          tenant && (
            <Setting
              key={tenant.id}
              icon="repeat"
              mark={autopay.trouble ? MARKS[autopay.trouble] : 'way'}
              name={tenants.length > 1 ? `${firstName(tenant.name)}’s autopay` : 'Autopay'}
              when={autopayStatus(autopay, today)}
            >
              <StopAutopay tenant={tenant} unitId={unitId} onItsWay={onItsWay} />
            </Setting>
          )
        );
      })}
    </SettingList>
  );
}

const afterGrace = (days: number) =>
  days ? `after ${days} ${days === 1 ? 'day' : 'days'} of grace` : 'the day after rent is due';

/** Turns off a tenant's autopay. They agreed to it themselves, so nobody else can turn it on. */
export function StopAutopay({
  tenant: { id, name },
  unitId,
  onItsWay,
  variant = 'secondary',
}: {
  tenant: { id: string; name: string };
  unitId: string;
  onItsWay: boolean;
  variant?: ComponentProps<typeof Ask>['variant'];
}) {
  const who = firstName(name);
  return (
    <Ask
      label="Turn off"
      name={`Turn off ${who}’s autopay`}
      title={`Turn off ${who}’s autopay?`}
      description={`${who} gets an email. Only ${who} can turn it on again.${still(onItsWay)}`}
      run={() => stopAutopayAction(id, unitId)}
      done="Autopay turned off"
      failed="That was not saved. Try again."
      variant={variant}
    />
  );
}
