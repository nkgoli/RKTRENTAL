'use client';

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from 'react';
import { newTenantAction } from '@/app/(manager)/leases/new/actions';
import look from '@/components/look/look.module.css';
import { Icon } from '@/components/shell/Icons';
import { cx } from '@/components/ui/cx';
import { namesInOrder } from '@/lib/lease-create/format';
import type { TenantOption } from '@/lib/lease-create/types';
import { initials } from '@/lib/properties/format';
import type { FieldErrors } from '@/lib/tenants/validation';
import { TextField, type PartProps } from './controls';
import styles from './editor.module.css';

export type ApplicantOption = {
  id: string;
  name: string;
  email: string | null;
  status: string;
  /** Set once the application was promoted; only tenants can be on a lease. */
  tenantId?: string;
};

const SHOWN = 8;
/** Applicants listed before "Show more". */
const FEW = 4;

const Person = ({ name, under }: { name: string; under: string }) => (
  <>
    <span className={look.face} aria-hidden="true">
      {initials(name)}
    </span>
    <span>
      <b>{name}</b>
      <small>{under}</small>
    </span>
  </>
);

/** Who rents the home. */
export function People({
  draft,
  update,
  errors,
  tenants,
  onNew,
  applicants = [],
  notice,
  noticeApplicantId,
  applicationsHref,
  onReview,
}: PartProps & {
  tenants: TenantOption[];
  /** Somebody was written down here and is a tenant from now on. */
  onNew: (tenant: TenantOption) => void;
  applicants?: ApplicantOption[];
  /** About an applicant this lease was started for. */
  notice?: string;
  noticeApplicantId?: string;
  applicationsHref: (applicantId?: string) => string;
  /** Saves the lease before leaving for Applications. */
  onReview: (href: string) => void;
}) {
  const id = useId();
  const [adding, setAdding] = useState(false);
  /** Somebody new is written down, with what was searched for. */
  const [writing, setWriting] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [all, setAll] = useState(applicants.length <= FEW + 1);
  const query = search.trim().toLowerCase();
  const { tenantIds, primaryTenantId } = draft;
  const chosen = tenantIds.flatMap((tenantId) => tenants.filter((one) => one.id === tenantId));
  const matches =
    query.length < 2
      ? []
      : tenants.filter(
          (tenant) =>
            !tenantIds.includes(tenant.id) &&
            `${tenant.name} ${tenant.email ?? ''}`.toLowerCase().includes(query),
        );

  // Who was just added or removed took the button with them, so the keyboard goes on from here.
  const more = useRef<HTMLElement>(null);
  const moved = useRef(false);
  useLayoutEffect(() => {
    if (moved.current) more.current?.focus({ preventScroll: true });
    moved.current = false;
  });
  const setTenants = (ids: string[], primary = primaryTenantId, known = tenants) => {
    moved.current = ids.length !== tenantIds.length;
    const first = ids.includes(primary) ? primary : (ids[0] ?? '');
    update({
      tenantIds: ids,
      primaryTenantId: first,
      tenantNames: namesInOrder(known, ids, first),
    });
  };
  const add = (tenantId: string, known = tenants) => {
    setTenants([...tenantIds, tenantId], undefined, known);
    setSearch('');
    setAdding(false);
    setWriting(null);
  };

  const application = (children: ReactNode, name?: string, applicantId?: string) => {
    const href = applicationsHref(applicantId);
    return (
      <a
        className={look.text}
        href={href}
        aria-label={name}
        onClick={(event) => {
          if (event.button || event.metaKey || event.ctrlKey || event.shiftKey) return;
          event.preventDefault();
          onReview(href);
        }}
      >
        {children}
      </a>
    );
  };
  const problem = errors.tenantIds ?? errors.primaryTenantId;

  return (
    <section className={styles.sec} data-shows="tenant_names" aria-labelledby={`${id}-title`}>
      <header className={cx(look.head, styles.head)}>
        <h2 id={`${id}-title`}>{chosen.length > 1 ? 'Tenants' : 'Tenant'}</h2>
        {application('Applications')}
      </header>
      {notice && (
        <p className={styles.note} role="note">
          <span>{notice}</span>
          {noticeApplicantId && application('Review', 'Review application', noticeApplicantId)}
        </p>
      )}
      {chosen.length > 0 && (
        <ul className={styles.list} aria-label="Selected tenants">
          {chosen.map((tenant) => (
            <li key={tenant.id} className={styles.pick}>
              <Person name={tenant.name} under={tenant.email ?? 'No email'} />
              {chosen.length > 1 && (
                <label className={styles.primary}>
                  <input
                    type="radio"
                    name={`${id}-primary`}
                    checked={primaryTenantId === tenant.id}
                    aria-label={`Primary tenant: ${tenant.name}`}
                    onChange={() => setTenants(tenantIds, tenant.id)}
                  />
                  <span aria-hidden="true">Primary</span>
                </label>
              )}
              <button
                type="button"
                className={look.ghost}
                aria-label={`Remove ${tenant.name}`}
                title="Remove"
                onClick={() => setTenants(tenantIds.filter((entry) => entry !== tenant.id))}
              >
                <Icon name="close" size={18} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {writing !== null || !tenants.length ? (
        <NewTenant
          given={writing ?? ''}
          missing={problem}
          saved={(tenant) => {
            onNew(tenant);
            add(tenant.id, [...tenants, tenant]);
          }}
          cancel={
            tenants.length > 0
              ? () => {
                  moved.current = true;
                  setWriting(null);
                }
              : undefined
          }
        />
      ) : chosen.length > 0 && !adding ? (
        <div>
          <button
            type="button"
            className={look.text}
            ref={(button) => void (more.current = button)}
            onClick={() => setAdding(true)}
          >
            Add a tenant
          </button>
        </div>
      ) : (
        <div className={styles.find}>
          <Icon name="search" size={18} />
          <input
            type="search"
            ref={(input) => void (more.current = input)}
            autoFocus={adding}
            value={search}
            placeholder="Name or email"
            aria-label="Search tenants by name or email"
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? `${id}-error` : undefined}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && adding) {
                event.stopPropagation();
                setSearch('');
                setAdding(false);
              }
              if (event.key !== 'Enter') return;
              event.preventDefault();
              // One name is left, so that is who was meant.
              if (matches.length === 1) add(matches[0].id);
            }}
          />
        </div>
      )}
      {problem && writing === null && tenants.length > 0 && (
        <p className={styles.error} id={`${id}-error`}>
          {problem}
        </p>
      )}
      {query.length >= 2 && (
        <p className="sr-only" role="status">
          {matches.length} {matches.length === 1 ? 'match' : 'matches'}
        </p>
      )}
      {matches.length > 0 && (
        <ul className={styles.list} aria-label="Matching tenants">
          {matches.slice(0, SHOWN).map((tenant) => (
            <li key={tenant.id}>
              <button
                type="button"
                className={styles.pick}
                aria-label={tenant.name}
                onClick={() => add(tenant.id)}
              >
                <Person name={tenant.name} under={tenant.email ?? 'No email'} />
                <Icon name="plus" size={18} />
              </button>
            </li>
          ))}
          {matches.length > SHOWN && (
            <li className={cx(look.mute, look.small)}>{matches.length - SHOWN} more</li>
          )}
        </ul>
      )}
      {query.length >= 2 && !matches.length && <p className={styles.quiet}>No matches</p>}
      {tenants.length > 0 && writing === null && (adding || !chosen.length) && (
        <div>
          <button
            type="button"
            className={look.text}
            onClick={() => {
              setWriting(search.trim());
              setSearch('');
            }}
          >
            New tenant
          </button>
        </div>
      )}
      {!chosen.length && applicants.length > 0 && (
        <div className={styles.set}>
          <span id={`${id}-applicants`}>Applicants</span>
          <ul className={styles.list} aria-labelledby={`${id}-applicants`}>
            {(all ? applicants : applicants.slice(0, FEW)).map((applicant) => {
              const { tenantId, name, status } = applicant;
              return (
                <li key={applicant.id}>
                  {tenantId ? (
                    <button
                      type="button"
                      className={styles.pick}
                      aria-label={name}
                      onClick={() => setTenants([...tenantIds, tenantId])}
                    >
                      <Person name={name} under={status} />
                      <Icon name="plus" size={18} />
                    </button>
                  ) : (
                    <div className={styles.pick}>
                      <Person name={name} under={status} />
                      {application('Review', `Review ${name}'s application`, applicant.id)}
                    </div>
                  )}
                </li>
              );
            })}
            {!all && (
              <li>
                <button type="button" className={look.text} onClick={() => setAll(true)}>
                  Show {applicants.length - FEW} more
                </button>
              </li>
            )}
          </ul>
        </div>
      )}
      <TextField
        label="Other occupants"
        value={draft.occupants}
        error={errors.occupants}
        shows="occupants"
        onChange={(occupants) => update({ occupants })}
      />
    </section>
  );
}

/** Somebody who never applied for the home. */
function NewTenant({
  given,
  missing,
  saved,
  cancel,
}: {
  /** What was searched for: a name, or an email. */
  given: string;
  /** Nobody is on the lease yet, and it is about to be sent. */
  missing?: string;
  saved: (tenant: TenantOption) => void;
  cancel?: () => void;
}) {
  const [person, setPerson] = useState({
    name: given.includes('@') ? '' : given,
    email: given.includes('@') ? given : '',
    phone: '',
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [failed, setFailed] = useState(false);
  const [pending, start] = useTransition();
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);
  const field = (key: keyof typeof person, label: string) => ({
    label,
    name: key,
    value: person[key],
    error: errors[key],
    onChange: (value: string) => setPerson({ ...person, [key]: value }),
  });
  return (
    <form
      ref={form}
      className={styles.new}
      aria-label="New tenant"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        start(async () => {
          setFailed(false);
          try {
            const result = await newTenantAction(data);
            if ('errors' in result) setErrors(result.errors);
            else saved(result.tenant);
          } catch {
            setFailed(true);
          }
        });
      }}
    >
      <TextField
        {...field('name', 'Name')}
        error={errors.name ?? missing}
        autoFocus={Boolean(cancel)}
        maxLength={120}
      />
      <div className={styles.half}>
        <TextField {...field('email', 'Email')} type="email" maxLength={254} />
        <TextField {...field('phone', 'Phone')} type="tel" />
      </div>
      {failed && (
        <p className={styles.error} role="alert">
          The tenant could not be added. Try again.
        </p>
      )}
      <div className={look.end}>
        {cancel && (
          <button type="button" className="btn btn-ghost" onClick={cancel}>
            Cancel
          </button>
        )}
        <button type="submit" className="btn btn-secondary" disabled={pending}>
          {pending ? 'Adding…' : 'Add tenant'}
        </button>
      </div>
    </form>
  );
}
