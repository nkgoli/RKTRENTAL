'use client';

import { useOptimistic, useState, useTransition } from 'react';
import { setOnlineAction } from '@/app/(manager)/payments/settings/actions';
import { LocalTime } from '@/components/lease-document/LocalTime';
import { Setting } from '@/components/settings/Settings';
import { load } from '@/components/shell/go';
import { Button, ConfirmDialog, Switch, useToast } from '@/components/ui';
import type { OnlinePayments } from '@/lib/payments/accounts';
import styles from './payment-settings.module.css';

export type OnlineView = Omit<OnlinePayments, 'detailsDue'> & { detailsDue: string | null };

/** Leads on to Stripe's page for the landlord's details. */
const DETAILS = '/payments/online';
const STRIPE = 'https://dashboard.stripe.com';
const FEES = 'https://stripe.com/pricing';

/** "one tenant", "3 tenants" */
export const tenants = (count: number) => (count === 1 ? 'one tenant' : `${count} tenants`);

const SAYS: Record<Exclude<OnlinePayments['state'], 'new' | 'on' | 'off'>, string> = {
  none: 'not connected to Stripe yet',
  demo: 'test payments, no money moves',
  details: 'Stripe needs your details',
  review: 'Stripe is checking your details',
  refused: 'Stripe can’t take this account',
};

/** By what tenants can pay with. */
export const BY: Record<string, string> = {
  'ach,card': 'by bank or card',
  ach: 'by bank',
  card: 'by card',
  '': 'only by card, and cards are off',
};

/** How tenants can pay online, and the landlord's own Stripe account that it goes to. */
export function OnlineSetting({
  online: { state, test, takes, needsDetails, detailsDue },
  cards,
  autopays,
}: {
  online: OnlineView;
  /** Tenants can pay by card. */
  cards: boolean;
  /** How many tenants have autopay on. */
  autopays: number;
}) {
  const toast = useToast();
  const [on, change] = useOptimistic(state === 'on');
  const [asking, setAsking] = useState(false);
  const [pending, start] = useTransition();
  const turn = (next: boolean, then: () => void) =>
    start(async () => {
      change(next && state !== 'new');
      try {
        const { problem } = await setOnlineAction(next);
        if (problem) toast.error(problem);
        else then();
      } catch {
        toast.error('That was not saved. Try again.');
      }
      setAsking(false);
    });

  const switchable = state === 'on' || state === 'off';
  const asks = state === 'on' && needsDetails;
  const says =
    state === 'new' ? (
      `by bank${cards ? ' or card' : ''}, into your own Stripe account`
    ) : !switchable ? (
      SAYS[state]
    ) : asks ? (
      <>
        Stripe needs more details
        {detailsDue && (
          <>
            {' '}
            by <LocalTime value={detailsDue} dateOnly />
          </>
        )}
      </>
    ) : (
      BY[takes.join()]
    );
  return (
    <Setting
      icon="bank"
      mark="paid"
      name="Online payments"
      when={
        <>
          {says}
          {test && state !== 'demo' && ' · test mode'}
          {state === 'new' && (
            <>
              {' · '}
              <Away href={FEES}>Stripe’s fees</Away>
            </>
          )}
          {(switchable || state === 'review' || state === 'refused') && (
            <>
              {' · '}
              <Away href={STRIPE}>Open Stripe</Away>
            </>
          )}
        </>
      }
    >
      {state === 'new' && (
        <Button
          variant="primary"
          disabled={pending}
          onClick={() => turn(true, () => load(DETAILS))}
        >
          {pending ? 'Opening Stripe…' : 'Set up'}
        </Button>
      )}
      {(state === 'details' || asks) && (
        <a className={`btn ${asks ? 'btn-secondary' : 'btn-primary'}`} href={DETAILS}>
          {asks ? 'Add details' : 'Continue'}
        </a>
      )}
      {switchable && (
        <Switch
          on={on}
          label="Online payments"
          onChange={(next) =>
            next ? turn(true, () => toast.success('Online payments are on')) : setAsking(true)
          }
        />
      )}
      <ConfirmDialog
        open={asking}
        onClose={() => setAsking(false)}
        title="Turn off online payments?"
        description={`Tenants can’t pay online any more.${
          autopays ? ` Autopay stops for ${tenants(autopays)}.` : ''
        }`}
        confirmLabel={pending ? 'Saving…' : 'Turn off'}
        pending={pending}
        onConfirm={() => turn(false, () => toast.success('Online payments are off'))}
      />
    </Setting>
  );
}

/** To a page of Stripe's. */
export const Away = ({ href, children }: { href: string; children: string }) => (
  <a className={styles.away} href={href} target="_blank" rel="noreferrer">
    {children}
  </a>
);
