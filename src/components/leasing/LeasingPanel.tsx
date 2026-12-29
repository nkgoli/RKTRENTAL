'use client';

import { useState, type ReactNode } from 'react';
import { fullDay, movesOf, shortDay, usd } from '@/lib/homes/look';
import type { Home, Offer } from '@/lib/homes/types';
import { listText } from '@/lib/lease-create/format';
import { parseMoney } from '@/lib/leases/core';
import { toCents } from '@/lib/ledger/core';
import type { SamePerson } from '@/lib/leasing/applicants';
import { onTime, paperHref, type Row } from '@/lib/leasing/steps';
import type { Invited, Leasing, Paper } from '@/lib/leasing/types';
import { useDecline } from '../applications/DeclineDialog';
import look from '../look/look.module.css';
import { Door, MoreMenu, Panel } from '../look/Panel';
import { useToast } from '../ui';
import { cx } from '../ui/cx';
import { Applicants, applicantsHref, NotChosen } from './Applicants';
import type { Deeds, Known } from './deeds';
import {
  ApplicationForm,
  InviteForm,
  OfferForm,
  ReportForm,
  RulesForm,
  SamePersonForm,
  WithdrawOffer,
} from './forms';
import { Listing, Questions } from './Listing';
import { ListingForm } from './ListingForm';
import { MarketRent } from './MarketRent';

/** What is being written down about a home. */
export type LeasingForm =
  | { kind: 'list' | 'rules' | 'offer' | 'apply' }
  | { kind: 'invite'; person?: { id: string; name: string; email: string } }
  | { kind: 'report'; applicant: string }
  | { kind: 'same'; person: SamePerson; known: Known };

type Entry = { label: string; href?: string; act?: () => void };

/** Everything about filling a home or renewing its lease, beside the list. */
export function LeasingPanel({
  row,
  leasing: { today, rules, noInvites },
  form,
  setForm,
  deeds,
  reload,
  close,
}: {
  row: Row;
  leasing: Leasing;
  form: LeasingForm | null;
  setForm: (form: LeasingForm | null) => void;
  deeds: Deeds;
  /** Loads everything again after something was saved. */
  reload: () => Promise<void>;
  close: () => void;
}) {
  const { opening, at, status, mark } = row;
  const { group, home, building, paper, applicants, invited, askCents, free, before } = opening;
  const { listing, questions } = opening;
  const { lease } = home;
  const names = listText(home.people.map(({ name }) => name));
  const toast = useToast();
  const { declining, decline, dialog } = useDecline({
    reload,
    letter: (id) => applicantsHref(opening, id),
  });
  const fills = group === 'fill';
  const offer = (!fills && lease?.offer) || null;
  const [rent, setRent] = useState(() => usd(offer?.rentCents ?? home.rentCents).slice(1));
  const offering = !fills && !paper && lease && (!offer || form?.kind === 'offer') ? lease : null;
  const applicant = form?.kind === 'report' && applicants.find(({ id }) => id === form.applicant);
  const opened = { done: () => (setForm(null), reload()), cancel: () => setForm(null) };
  const [withdrawing, setWithdrawing] = useState<Offer | null>(null);
  const step = !form
    ? offering
      ? 'terms'
      : (offer?.answer ?? '')
    : form.kind === 'report'
      ? `report ${form.applicant}`
      : form.kind === 'same'
        ? `same ${form.person.application}`
        : form.kind === 'invite'
          ? `invite ${form.person?.id ?? ''}`
          : form.kind;

  const details = { label: 'Details', href: `/properties/${building.id}?unit=${home.id}` };
  // Who came with a signed lease is written down beside the homes.
  const signed =
    home.state === 'vacant' && !home.starts
      ? [{ label: 'Add tenants', href: `/properties?home=${home.id}&form=tenants` }]
      : [];
  const invite = { label: 'Invite', act: () => setForm({ kind: 'invite' }) };
  const apply = { label: 'Add application', act: () => setForm({ kind: 'apply' }) };
  const list = { label: 'List', act: () => setForm({ kind: 'list' }) };
  const write = { label: 'Write lease', href: `/leases/new?unit=${home.id}` };
  const renew = { label: 'Write lease', href: `/leases/new?renew=${lease?.id}` };
  const leaving = { label: 'Moving out', href: movesOf(home) };
  const change = { label: 'Change offer', act: () => setForm({ kind: 'offer' }) };
  const withdraw = { label: 'Withdraw offer', act: () => setWithdrawing(offer) };
  const { main, more } = ((): { main: Entry[]; more: Entry[] } => {
    if (paper)
      return {
        main: [{ label: 'Open lease', href: paperHref(paper) }],
        more: fills
          ? [...signed, details]
          : [...(offer && paper.state === 'draft' ? [withdraw] : []), leaving, details],
      };
    if (fills) {
      const all = { label: 'Applications', href: applicantsHref(opening) };
      const unlisted = listing ? [] : [list];
      if (at === 2)
        return {
          main: [{ label: 'Write lease', act: () => deeds.write(home.id) }],
          more: [invite, apply, ...unlisted, ...signed, all, details],
        };
      if (at === 1)
        return { main: [invite], more: [apply, ...unlisted, write, ...signed, all, details] };
      return listing
        ? { main: [invite, write], more: [apply, ...signed, all, details] }
        : { main: [list, invite], more: [apply, write, ...signed, all, details] };
    }
    if (!offer) return { main: [], more: [renew, leaving, details] };
    const agreed = { label: 'Agreed', act: () => deeds.answer(offer, 'agreed') };
    const declined = { label: 'Declined', act: () => deeds.answer(offer, 'declined') };
    const undo = { label: 'Undo answer', act: () => deeds.answer(offer, null) };
    if (offer.answer === 'agreed')
      return { main: [renew], more: [change, declined, undo, withdraw, leaving, details] };
    if (offer.answer === 'declined')
      return {
        main: [{ ...change, label: 'Offer again' }, leaving],
        more: [agreed, undo, withdraw, renew, details],
      };
    return {
      main: [agreed, declined],
      more: [
        ...(offer.reminded === today ? [] : [{ label: 'Remind', act: () => deeds.remind(offer) }]),
        ...[change, withdraw, renew, leaving, details],
      ],
    };
  })();
  const menu = (className?: string) => (
    <MoreMenu label={`More about ${home.name}`} className={className}>
      {more.map(({ label, href, act }) => (
        <li key={label}>
          {href ? (
            <a href={href}>{label}</a>
          ) : (
            <button type="button" onClick={act}>
              {label}
            </button>
          )}
        </li>
      ))}
    </MoreMenu>
  );
  const typed = offering && parseMoney(rent);

  return (
    <Panel label={home.name} step={step} close={close}>
      <Door
        title={home.no || home.name}
        word={!home.no || home.no.length > 6}
        mark={mark}
        under={home.no && building.name}
        status={status}
        close={close}
      />
      {form?.kind === 'list' && (
        <ListingForm
          unit={home.id}
          open={Boolean(listing)}
          free={free}
          today={today}
          done={(href) => {
            toast.success(listing ? 'Listing saved' : 'Listing published', { label: 'View', href });
            return opened.done();
          }}
          cancel={opened.cancel}
        />
      )}
      {form?.kind === 'invite' && (
        <InviteForm
          key={form.person?.id}
          unit={home.id}
          person={form.person}
          unavailable={noInvites}
          {...opened}
        />
      )}
      {form?.kind === 'apply' && (
        <ApplicationForm unit={home.id} view={(id) => applicantsHref(opening, id)} {...opened} />
      )}
      {form?.kind === 'rules' && <RulesForm rules={rules} {...opened} />}
      {applicant && <ReportForm key={applicant.id} applicant={applicant} {...opened} />}
      {form?.kind === 'same' && (
        <SamePersonForm
          key={form.person.application}
          person={form.person}
          busy={deeds.doing === home.id}
          yes={() =>
            deeds.write(home.id, {
              ...form.known,
              [form.person.application]: form.person.tenant.id,
            })
          }
          cancel={opened.cancel}
        />
      )}
      {fills && !paper && applicants.length > 0 && (
        <Applicants
          opening={opening}
          rules={rules}
          today={today}
          doing={deeds.doing || declining[0]}
          about={{
            choose: deeds.choose,
            screen: deeds.screen,
            report: ({ id }) => setForm({ kind: 'report', applicant: id }),
            decline: ({ id }) => decline([id]),
          }}
          openRules={() => setForm({ kind: 'rules' })}
        />
      )}
      {home.leftOver && (
        <NotChosen
          opening={opening}
          people={home.leftOver.people}
          doing={declining}
          decline={decline}
        />
      )}
      {dialog}
      {withdrawing && (
        <WithdrawOffer
          offer={withdrawing}
          names={names}
          today={today}
          close={() => setWithdrawing(null)}
          done={(mails) => {
            setWithdrawing(null);
            deeds.withdrawn(mails);
            return reload();
          }}
        />
      )}
      {!form && main.length > 0 && (
        <div className={cx(look.acts, home.leftOver && look.apart)}>
          {main.map(({ label, href, act }, index) => {
            // What is finished needs nothing pressing any more.
            const className = `btn btn-${index || at === 4 || (fills && at === 1) ? 'secondary' : 'primary'}`;
            return href ? (
              <a key={label} className={className} href={href}>
                {label}
              </a>
            ) : (
              <button
                key={label}
                type="button"
                className={className}
                disabled={[home.id, offer?.id].includes(deeds.doing)}
                onClick={act}
              >
                {label}
              </button>
            );
          })}
          {menu()}
        </div>
      )}
      {fills ? paper && <NextLease paper={paper} today={today} /> : <Living home={home} />}
      {!fills && paper && <NextLease paper={paper} today={today} renews />}
      {offer &&
        !offering &&
        // What they say to it still counts while the lease is only a draft.
        (!paper || (paper.state === 'draft' && offer.answer !== 'agreed')) && (
          <Offered offer={offer} today={today} />
        )}
      {questions.length > 0 && (
        <Questions
          questions={questions}
          home={listing?.home.title ?? 'your question'}
          today={today}
          deeds={deeds}
          invite={({ id, name, email }) => setForm({ kind: 'invite', person: { id, name, email } })}
        />
      )}
      {listing && form?.kind !== 'list' && (
        <Listing
          unit={home.id}
          listing={listing}
          today={today}
          deeds={deeds}
          edit={() => setForm({ kind: 'list' })}
        />
      )}
      {fills && !paper && invited.length > 0 && <Invitations invited={invited} today={today} />}
      <MarketRent
        home={home.id}
        cents={
          offering
            ? typed
              ? toCents(typed)
              : 0
            : (paper?.rentCents ?? offer?.rentCents ?? (fills ? askCents : home.rentCents))
        }
      />
      {offering && (
        <OfferForm
          lease={offering}
          names={names}
          free={free}
          today={today}
          rent={rent}
          setRent={setRent}
          sent={(mails) => {
            deeds.offered(mails);
            return opened.done();
          }}
          {...(offer ? { cancel: opened.cancel } : { beside: menu(look.away) })}
        />
      )}
      <section className={look.sec}>
        <h2>Files</h2>
        <div className={look.files}>
          <a className={look.text} href={`/properties/${building.id}/media?unit=${home.id}`}>
            Photos
          </a>
          {before && (
            <a className={look.text} href={`/leases/${before}`}>
              {fills ? 'Last lease' : 'Lease'}
            </a>
          )}
        </div>
      </section>
    </Panel>
  );
}

const Line = ({ name, children }: { name: ReactNode; children: ReactNode }) => (
  <div className={look.line}>
    <span className={look.mute}>{name}</span>
    <span>{children}</span>
  </div>
);

/** Who lives there now, for how much, and how well that went. */
function Living({ home: { people, rentCents, year } }: { home: Home }) {
  const { good, of } = onTime({ year });
  return (
    <section className={look.sec}>
      <Line name={people.length === 1 ? 'Tenant' : 'Tenants'}>
        {people.map(({ id, name }, index) => (
          <span key={id}>
            {index > 0 && ', '}
            <a href={`/tenants/${id}`}>{name}</a>
          </span>
        ))}
      </Line>
      <Line name="Rent now">{usd(rentCents)}</Line>
      {of > 0 && (
        <Line name="Paid on time">
          {good} of {of} {of === 1 ? 'month' : 'months'}
        </Line>
      )}
    </section>
  );
}

/** The lease that comes next. */
function NextLease({ paper, today, renews }: { paper: Paper; today: string; renews?: boolean }) {
  const { who, rentCents, from, to, state, signed, of } = paper;
  return (
    <section className={look.sec}>
      {renews ? <h2>New lease</h2> : who && <Line name="Tenant">{who}</Line>}
      <Line name={renews ? 'Starts' : from > today ? 'Moves in' : 'Moved in'}>
        {shortDay(from, today)}
      </Line>
      <Line name="Until">{to ? fullDay(to) : 'Month to month'}</Line>
      <Line name="Rent">{usd(rentCents)}</Line>
      {state === 'sent' && of > 0 && (
        <Line name="Signed">
          {signed} of {of}
        </Line>
      )}
    </section>
  );
}

function Offered({ offer, today }: { offer: Offer; today: string }) {
  const { rentCents, until, sent, reminded, answer, answered } = offer;
  const [word, day] = answer
    ? [answer === 'agreed' ? 'Agreed' : 'Declined', answered!]
    : reminded
      ? ['Reminded', reminded]
      : ['Sent', sent];
  return (
    <section className={look.sec}>
      <div className={look.head}>
        <h2>Offer</h2>
        <span className={look.mute}>{`${word} ${shortDay(day, today)}`}</span>
      </div>
      <Line name="New rent">{usd(rentCents)}</Line>
      <Line name="Until">{fullDay(until)}</Line>
    </section>
  );
}

const INVITED: Record<Invited['state'], string> = {
  sent: 'Sent',
  unsent: 'Not sent',
  failed: 'Email failed',
  unknown: 'Email unconfirmed',
  expired: 'Expired',
};

/** Those who can apply and haven't yet. */
function Invitations({ invited, today }: { invited: Invited[]; today: string }) {
  return (
    <section className={look.sec}>
      <h2>Invited</h2>
      {invited.map(({ id, name, asked, state, sent }) => (
        <div key={id} className={look.line}>
          <a className={look.text} href={`/applications/invitations/${id}`}>
            {name}
          </a>
          <span className={look.mute}>
            {state !== 'sent' || !sent
              ? INVITED[state]
              : `${asked ? 'From listing' : 'Sent'} ${shortDay(sent, today)}`}
          </span>
        </div>
      ))}
    </section>
  );
}
