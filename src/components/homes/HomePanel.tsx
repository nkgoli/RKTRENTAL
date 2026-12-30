'use client';

import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { may, runsAll } from '@/lib/auth/areas';
import { AT_NAME, conditionPath, progressText } from '@/lib/condition/core';
import { depositPath, depositState } from '@/lib/deposits/core';
import {
  autopayStatus,
  fullDay,
  lastDayOf,
  MONTH_MARKS,
  monthName,
  endsLaterBy,
  faceOf,
  firstName,
  movesOf,
  shortDay,
  statusOf,
  usd,
  type Look,
} from '@/lib/homes/look';
import type { Autopay, Building, Home, Homes, Person } from '@/lib/homes/types';
import { addMonths } from '@/lib/ledger/core';
import type { RepairStage } from '@/lib/maintenance/stages';
import { inboxPath, membersOf } from '@/lib/messages/core';
import { callTo } from '@/lib/phone';
import { initials } from '@/lib/properties/format';
import look from '../look/look.module.css';
import { Door, MoreMenu, Panel } from '../look/Panel';
import { LatestNotes } from '../notes/Notes';
import { Icon } from '../shell/Icons';
import { useMember } from '../shell/member';
import { cx } from '../ui/cx';
import { FactsForm } from './FactsForm';
import styles from './homes.module.css';
import { PaymentForm } from './PaymentForm';
import { ReminderForm } from './ReminderForm';
import { RepairForm } from './RepairForm';
import { NextRepair, Repairs } from './Repairs';
import { TenantsForm } from './TenantsForm';
import { NewEntry, ThisYear } from './ThisYear';
import { UploadForm } from './UploadForm';

/** What is being written down about a home, or for a whole building: a repair, a cost, other income. */
export type HomeForm = {
  kind: 'payment' | 'repair' | 'reminder' | 'tenants' | 'lease' | 'facts' | 'cost' | 'income';
  /** Its id, or the one of the building. */
  home: string;
  /** The repair to take further, and how far it is going to be. */
  repair?: string;
  stage?: RepairStage;
  /** The field somebody came for. */
  first?: string;
};
type Start = (kind: HomeForm['kind'], more?: Omit<HomeForm, 'kind' | 'home'>) => void;

/** Where somebody writes to them: in the app, or with their own mail where that isn't theirs. */
const write = (people: Person[], inApp: boolean) =>
  inApp
    ? inboxPath('LANDLORD', membersOf(people.map(({ id }) => id)))
    : `mailto:${people.flatMap(({ email }) => email ?? [])}`;

/** What of a home is theirs to look after. */
function useAreas() {
  const who = useMember();
  return {
    money: may(who, 'MONEY'),
    leasing: may(who, 'LEASING'),
    repairs: may(who, 'REPAIRS'),
    all: runsAll(who),
  };
}

/** Everything about one home, beside the page it was opened from. */
export function HomePanel({
  home,
  building,
  homes,
  seen,
  vendors,
  email,
  form,
  setForm,
  reload,
  close,
}: {
  home: Home;
  building: Pick<Building, 'id' | 'name'>;
  homes: Homes;
  /** What its head and its buttons are about. */
  seen: Look;
  vendors: string[];
  /** Emails can be sent. */
  email: boolean;
  form: HomeForm | null;
  setForm: (form: HomeForm | null) => void;
  /** Loads the homes again after something was saved. */
  reload: () => Promise<void>;
  close: () => void;
}) {
  const { today } = homes;
  const { money, leasing, repairs, all } = useAreas();
  const vacant = home.state === 'vacant';
  const start: Start = (kind, more) => setForm({ kind, home: home.id, ...more });
  const done = async () => {
    setForm(null);
    await reload();
  };
  const cancel = () => setForm(null);
  const here = `${usePathname()}?home=${home.id}`;
  const details = `/properties/${building.id}?unit=${home.id}`;
  /** What is for a house is for all of its property. */
  const place = { propertyId: building.id, unitId: home.no ? home.id : null };
  return (
    <Panel label={home.name} step={form ? `${form.kind}${form.repair ?? ''}` : ''} close={close}>
      <Door
        title={home.no || home.name}
        word={!home.no || home.no.length > 6}
        mark={faceOf(home, seen, today).mark}
        under={home.no && building.name}
        status={statusOf(home, seen, homes)}
        close={close}
      />
      {form?.kind === 'payment' && home.lease ? (
        <PaymentForm home={home} lease={home.lease.id} done={done} cancel={cancel} />
      ) : form?.kind === 'reminder' && home.lease ? (
        <ReminderForm lease={home.lease.id} done={done} cancel={cancel} />
      ) : form?.kind === 'tenants' && vacant ? (
        <TenantsForm home={home} email={email} done={done} cancel={cancel} />
      ) : form?.kind === 'lease' ? (
        <UploadForm home={home} email={email} done={done} cancel={cancel} />
      ) : form?.kind === 'facts' ? (
        <FactsForm home={home.id} first={form.first} done={done} cancel={cancel} />
      ) : form?.kind === 'cost' || form?.kind === 'income' ? (
        <NewEntry
          kind={form.kind}
          place={place}
          homes={homes}
          reload={reload}
          done={done}
          cancel={cancel}
        />
      ) : form?.kind === 'repair' ? (
        <RepairForm
          key={form.repair}
          at={{ unitId: home.id }}
          people={home.people}
          repair={home.repairs.find(({ id }) => id === form.repair)}
          stage={form.stage}
          vendors={vendors}
          back={here}
          done={done}
          cancel={cancel}
        />
      ) : vacant && !leasing && !repairs ? (
        <div className={look.acts}>
          <a className="btn btn-secondary" href={details}>
            Details
          </a>
        </div>
      ) : (
        <div className={look.acts}>
          <Acts home={home} seen={seen} today={today} start={start} />
          <MoreMenu label={`More about ${home.name}`}>
            <li>
              <a href={details}>Details</a>
            </li>
            {all && (
              <li>
                <button type="button" onClick={() => start('facts')}>
                  Edit
                </button>
              </li>
            )}
            {money && home.lease && (
              <li>
                <a href={`/leases/${home.lease.id}/ledger`}>Payments</a>
              </li>
            )}
            {leasing && (
              <li>
                <a href={`/properties/${building.id}/leases?unit=${home.id}`}>All leases</a>
              </li>
            )}
            {leasing && (
              <li>
                <button type="button" onClick={() => start('lease')}>
                  Upload lease
                </button>
              </li>
            )}
            {leasing && home.people.length > 0 && (
              <li>
                <a href={movesOf(home)}>Moving out</a>
              </li>
            )}
            {repairs && (
              <li>
                <a href={`/properties/${building.id}/maintenance?unit=${home.id}`}>All repairs</a>
              </li>
            )}
            <li>
              <a href={`/properties/${building.id}/media?unit=${home.id}`}>Photos</a>
            </li>
          </MoreMenu>
        </div>
      )}
      {!vacant && (
        <section className={cx(look.sec, look.people)}>
          {home.people.map((person) => (
            <div className={look.person} key={person.id}>
              <span className={look.face} aria-hidden="true">
                {initials(person.name)}
              </span>
              <span>
                <b>{leasing ? <a href={`/tenants/${person.id}`}>{person.name}</a> : person.name}</b>
                <small>{person.phone || person.email}</small>
              </span>
              {person.phone && (
                <a
                  className={look.ghost}
                  aria-label={`Call ${person.name}`}
                  href={callTo(person.phone)}
                >
                  <Icon name="phone" size={20} />
                </a>
              )}
              {(leasing || person.email) && (
                <a
                  className={look.ghost}
                  aria-label={`${leasing ? 'Message' : 'Email'} ${person.name}`}
                  href={write([person], leasing)}
                >
                  <Icon name="mail" size={20} />
                </a>
              )}
            </div>
          ))}
        </section>
      )}
      {(money || leasing) && (
        <section className={look.sec}>
          <div className={look.head}>
            <h2>{vacant ? 'Asking rent' : 'Rent'}</h2>
            {vacant && !home.rentCents && all ? (
              <button
                type="button"
                className={look.text}
                aria-label="Set asking rent"
                onClick={() => start('facts', { first: 'listedRent' })}
              >
                Set
              </button>
            ) : (
              <span className={look.mute}>
                {home.rentCents ? `${usd(home.rentCents)} a month` : 'Not set'}
              </span>
            )}
          </div>
          {!vacant && money && <Year home={home} month={homes.month} />}
          {home.autopay.map((autopay) => (
            <Line key={autopay.person}>
              <span>{payerOf(home, autopay)}</span>
              <span className={autopay.trouble === 'failed' ? styles.bad : look.mute}>
                {autopayStatus(autopay, today)}
              </span>
            </Line>
          ))}
        </section>
      )}
      {vacant
        ? leasing && <Leasing home={home} today={today} />
        : home.lease &&
          (leasing ? (
            <Lease home={home} today={today} />
          ) : (
            (home.lease.leaves || home.lease.next) && (
              <section className={look.sec}>
                <h2>Moves</h2>
                <Moves home={home} today={today} />
              </section>
            )
          ))}
      {repairs && <Repairs repairs={home.repairs} start={(more) => start('repair', more)} />}
      {money && home.otherIncomeCents > 0 && (
        <ThisYear
          kind="income"
          place={place}
          cents={home.otherIncomeCents}
          add={() => start('income')}
        />
      )}
      {money && (
        <ThisYear kind="cost" place={place} cents={home.spentCents} add={() => start('cost')} />
      )}
      <LatestNotes
        about={{ unitId: home.id }}
        notes={home.notes}
        noteCount={home.noteCount}
        all={`${details}#notes`}
        changed={reload}
      />
      {home.condition.length > 0 && <Condition home={home} />}
      {home.deposits.length > 0 && (
        <section className={look.sec}>
          <h2>Deposit</h2>
          {home.deposits.map((line) => (
            <Line key={line.leaseId}>
              <span className={styles.names}>
                <a className={look.text} href={depositPath('LANDLORD', line.leaseId)}>
                  {line.who.join(', ')}
                </a>
              </span>
              <span className={line.due && line.due < today ? styles.bad : look.mute}>
                {depositState(line, today)}
              </span>
            </Line>
          ))}
        </section>
      )}
      {(home.files.length > 0 || home.photos > 0) && (
        <section className={look.sec}>
          <h2>Files</h2>
          <div className={look.files}>
            {home.files.map(({ id, name }) => (
              <a key={id} className={look.text} href={`/api/files/${id}/preview`} target="_blank">
                {name}
              </a>
            ))}
            {home.photos > 0 && (
              <a className={look.text} href={`/properties/${building.id}/media?unit=${home.id}`}>
                {home.photos === 1 ? '1 photo' : `${home.photos} photos`}
              </a>
            )}
          </div>
        </section>
      )}
    </Panel>
  );
}

/** The one or two things most likely to be done next. */
function Acts({
  home,
  seen,
  today,
  start,
}: {
  home: Home;
  seen: Look;
  today: string;
  start: Start;
}) {
  const { money, leasing, repairs } = useAreas();
  const main = 'btn btn-primary';
  const other = 'btn btn-secondary';
  const inLeasing = (label = 'Open in Leasing') => (
    <a className={main} href={`/leasing?home=${home.id}`}>
      {label}
    </a>
  );
  const repair = (className: string) => (
    <button type="button" className={className} onClick={() => start('repair')}>
      New repair
    </button>
  );
  const message = home.people.some(({ email }) => leasing || email) && (
    <a className={other} href={write(home.people, leasing)}>
      {leasing ? 'Message' : 'Email'}
    </a>
  );
  if (home.state === 'vacant')
    return leasing ? (
      <>
        {inLeasing()}
        {!home.starts && (
          <button type="button" className={other} onClick={() => start('tenants')}>
            Add tenants
          </button>
        )}
      </>
    ) : (
      repairs && repair(main)
    );
  if (seen === 'repairs')
    return (
      <>
        <NextRepair repairs={home.repairs} start={(more) => start('repair', more)} />
        {message}
      </>
    );
  const last = lastDayOf(home);
  if (seen === 'leases' && home.lease && !home.lease.next && (!last || last <= endsLaterBy(today)))
    return (
      <>
        {home.draft ? (
          <a className={main} href={`/leases/new?draft=${home.draft.id}`}>
            Finish lease
          </a>
        ) : (
          inLeasing(home.lease.leaves || home.lease.offer ? undefined : 'Offer renewal')
        )}
        {message}
      </>
    );
  if (!money)
    return (
      <>
        {repairs && repair(other)}
        {message}
      </>
    );
  const late = home.state === 'late';
  return (
    <>
      <button type="button" className={late ? main : other} onClick={() => start('payment')}>
        Record payment
      </button>
      {late && home.reminded === today ? (
        <span className={cx(other, look.did)}>Reminder sent</span>
      ) : late ? (
        <button type="button" className={other} onClick={() => start('reminder')}>
          Send reminder
        </button>
      ) : repairs ? (
        repair(other)
      ) : (
        message
      )}
    </>
  );
}

/** "Autopay", and whose it is where several people live. */
function payerOf({ people }: Home, { person }: Autopay): string {
  const who = people.length > 1 && people.find(({ id }) => id === person);
  return who ? `${firstName(who.name)}’s autopay` : 'Autopay';
}

const Line = ({ mute, children }: { mute?: boolean; children: ReactNode }) => (
  <div className={cx(look.line, mute && look.mute)}>{children}</div>
);

/** The last twelve months of rent, this one last. */
function Year({ home, month }: { home: Home; month: string }) {
  return (
    <ol className={styles.year}>
      {home.year.map((mark, index) => {
        const name = monthName(addMonths(month, index - 11));
        const { label, mark: colour } = MONTH_MARKS[mark];
        return (
          <li key={index} title={`${name}: ${label}`}>
            <i data-mark={colour} />
            <span aria-hidden="true">{name[0]}</span>
            <span className="sr-only">{`${name}: ${label}`}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** The photos and notes of a move. Whose it is only has to be said of others than who lives there. */
function Condition({ home }: { home: Home }) {
  const here = home.people.map(({ name }) => name).join();
  return (
    <section className={look.sec}>
      <h2>Condition</h2>
      {home.condition.map((line) => (
        <Line key={`${line.leaseId}${line.at}`}>
          <span>
            <a className={look.text} href={conditionPath('LANDLORD', line)}>
              {AT_NAME[line.at]}
            </a>
            {line.who.join() !== here && (
              <small className={styles.whose}>{line.who.join(', ')}</small>
            )}
          </span>
          <span className={look.mute}>{progressText(line.progress, 'LANDLORD', 'tenant')}</span>
        </Line>
      ))}
    </section>
  );
}

const DAY = 86_400_000;

/** How far a lease has run. */
function Lease({ home, today }: { home: Home; today: string }) {
  const lease = home.lease!;
  const { from, to, monthly, leaves, next, offer } = lease;
  const [begin, end, now] = [from, to ?? from, today].map((day) => Date.parse(day));
  const part = Math.min(1, Math.max(0, (now - begin) / (end + DAY - begin)));
  return (
    <section className={look.sec}>
      <div className={look.head}>
        <h2>Lease</h2>
        <a className={look.text} href={`/leases/${lease.id}`}>
          Open
        </a>
      </div>
      {to ? (
        <>
          <div className={look.track}>
            <i style={{ width: `${Math.round(part * 100)}%` }} />
          </div>
          <div className={cx(look.head, look.mute, look.small)}>
            <span>{fullDay(from)}</span>
            <span>{fullDay(to)}</span>
          </div>
        </>
      ) : (
        <Line mute>
          <span>Month to month</span>
          <span>{`Since ${fullDay(monthly ?? from)}`}</span>
        </Line>
      )}
      <Moves home={home} today={today} />
      {!next && home.draft && (
        <Line>
          <a className={look.text} href={`/leases/new?draft=${home.draft.id}`}>
            Finish lease
          </a>
          <span className={look.mute}>Draft</span>
        </Line>
      )}
      {!next && !home.draft && !leaves && offer && (
        <Line>
          <a className={look.text} href={`/leasing?home=${home.id}`}>
            New lease
          </a>
          <span className={look.mute}>
            {offer.answer
              ? offer.answer === 'agreed'
                ? 'Agreed'
                : 'Declined'
              : `Offered ${shortDay(offer.sent, today)}`}
          </span>
        </Line>
      )}
    </section>
  );
}

/** When those who live there leave, and who comes after them. */
function Moves({ home, today }: { home: Home; today: string }) {
  const { leasing } = useAreas();
  const { leaves, next } = home.lease!;
  const after = next && (next.same ? 'Renewed' : 'Next tenant');
  return (
    <>
      {leaves && (
        <Line>
          <span>{leaves < today ? 'Moved out' : 'Moves out'}</span>
          <span className={look.mute}>{fullDay(leaves)}</span>
        </Line>
      )}
      {next && (
        <Line>
          {leasing ? (
            <a className={look.text} href={`/leases/${next.id}`}>
              {after}
            </a>
          ) : (
            <span>{next.who}</span>
          )}
          <span className={look.mute}>
            {next.same && next.to
              ? `Until ${fullDay(next.to)}`
              : `From ${shortDay(next.from, today)}`}
          </span>
        </Line>
      )}
    </>
  );
}

/** How far a vacant home is on its way to new tenants. */
function Leasing({ home, today }: { home: Home; today: string }) {
  const { applicants, starts, draft, chosen, asked, listed } = home;
  return (
    <section className={look.sec}>
      <div className={look.head}>
        <h2>Leasing</h2>
        <span className={look.mute}>
          {starts
            ? `${starts.who} from ${shortDay(starts.from, today)}`
            : draft
              ? 'Lease to finish'
              : chosen
                ? chosen.who
                : applicants
                  ? `${applicants} ${applicants === 1 ? 'applicant' : 'applicants'}`
                  : asked
                    ? `${asked.count} ${asked.count === 1 ? 'question' : 'questions'}`
                    : listed
                      ? `Listed ${shortDay(listed, today)}`
                      : 'No applicants'}
        </span>
      </div>
    </section>
  );
}
