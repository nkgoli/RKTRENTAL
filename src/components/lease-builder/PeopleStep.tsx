'use client';

import { useId, useState } from 'react';
import { cx } from '@/components/ui/cx';
import ws from '@/components/lease-document/workspace.module.css';
import { namesInOrder } from '@/lib/lease-create/format';
import type { TenantOption } from '@/lib/lease-create/types';
import { TextField, type StepProps } from './controls';
import { Glyph } from './icons';
import styles from './lease-builder.module.css';

export type ApplicantOption = {
  id: string;
  name: string;
  email: string;
  status: string;
  /** Set once the application was promoted; only tenants can be on a lease. */
  tenantId?: string;
};

const SHOWN = 8;
/** Applicants listed before "Show more". */
const FEW = 4;

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase())
    .filter((_, index, all) => index === 0 || index === all.length - 1)
    .join('');

const Person = ({ name, email }: { name: string; email: string | null }) => (
  <>
    <span className={styles.avatar} aria-hidden="true">
      {initials(name)}
    </span>
    <span className={styles.personText}>
      <strong>{name}</strong>
      <span>{email ?? 'No email'}</span>
    </span>
  </>
);

export function PeopleStep({
  draft,
  update,
  errors,
  tenants,
  applicants = [],
  notice,
  noticeApplicantId,
  applicationsHref,
  onReviewApplicants,
}: StepProps & {
  tenants: TenantOption[];
  applicants?: ApplicantOption[];
  /** About an applicant this lease was started for. */
  notice?: string;
  noticeApplicantId?: string;
  applicationsHref: (applicantId?: string) => string;
  /** Saves the lease before leaving for Applications. */
  onReviewApplicants: (href: string) => void;
}) {
  const id = useId();
  const [search, setSearch] = useState('');
  const [all, setAll] = useState(applicants.length <= FEW + 1);
  const query = search.trim().toLowerCase();
  const { tenantIds, primaryTenantId } = draft;
  const selected = tenantIds.flatMap((tenantId) => tenants.filter((t) => t.id === tenantId));
  const matches =
    query.length < 2
      ? []
      : tenants.filter((tenant) =>
          `${tenant.name} ${tenant.email ?? ''}`.toLowerCase().includes(query),
        );

  const setTenants = (ids: string[], primary = primaryTenantId) => {
    const first = ids.includes(primary) ? primary : (ids[0] ?? '');
    update({
      tenantIds: ids,
      primaryTenantId: first,
      tenantNames: namesInOrder(tenants, ids, first),
    });
  };
  const toggle = (tenantId: string, on: boolean) =>
    setTenants([...tenantIds.filter((entry) => entry !== tenantId), ...(on ? [tenantId] : [])]);

  const applicationLink = (label: string, name: string, applicantId?: string) => {
    const href = applicationsHref(applicantId);
    return (
      <a
        className={ws.textButton}
        href={href}
        aria-label={name}
        onClick={(event) => {
          if (event.button || event.metaKey || event.ctrlKey || event.shiftKey) return;
          event.preventDefault();
          onReviewApplicants(href);
        }}
      >
        {label}
      </a>
    );
  };

  return (
    <>
      {notice && (
        <p className={ws.banner} data-tone="warn">
          <Glyph name="alert" />
          <strong>{notice}</strong>
          {noticeApplicantId &&
            applicationLink('Review', 'Review application', noticeApplicantId)}
        </p>
      )}
      <section className={styles.group} data-shows="tenant_names" aria-labelledby={`${id}tenants`}>
        <header className={styles.groupHead}>
          <h3 className={styles.groupTitle} id={`${id}tenants`}>
            Tenants
          </h3>
          {applicationLink('Applications', 'Review applicants for this unit')}
        </header>
        {selected.length > 0 && (
          <ul className={styles.people} aria-label="Selected tenants">
            {selected.map((tenant) => (
              <li key={tenant.id}>
                <Person name={tenant.name} email={tenant.email} />
                {selected.length > 1 && (
                  <label className={styles.primaryPick}>
                    <input
                      type="radio"
                      name={`${id}primary`}
                      checked={primaryTenantId === tenant.id}
                      aria-label={`Primary tenant: ${tenant.name}`}
                      onChange={() => setTenants(tenantIds, tenant.id)}
                    />
                    <span aria-hidden="true">Primary</span>
                  </label>
                )}
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Remove ${tenant.name}`}
                  onClick={() => toggle(tenant.id, false)}
                >
                  <Glyph name="close" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {tenants.length > 0 ? (
          <div className={styles.searchField}>
            <Glyph name="search" />
            <input
              className={ws.control}
              type="search"
              value={search}
              placeholder="Add a tenant"
              aria-label="Search tenants by name or email"
              aria-invalid={errors.tenantIds ? true : undefined}
              aria-describedby={errors.tenantIds ? `${id}tenants-error` : undefined}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                // One name is left, so that is who was meant.
                if (matches.length !== 1) return;
                toggle(matches[0].id, true);
                setSearch('');
              }}
            />
          </div>
        ) : (
          <p className={styles.empty}>No tenants yet. Promote an approved applicant.</p>
        )}
        {errors.tenantIds && (
          <p className={ws.problem} id={`${id}tenants-error`}>
            {errors.tenantIds}
          </p>
        )}
        {query.length >= 2 && (
          <p className={ws.srOnly} role="status">
            {matches.length} {matches.length === 1 ? 'match' : 'matches'}
          </p>
        )}
        {matches.length > 0 && (
          <div className={styles.results} role="group" aria-label="Matching tenants">
            {matches.slice(0, SHOWN).map((tenant) => (
              <label key={tenant.id}>
                <Person name={tenant.name} email={tenant.email} />
                <input
                  type="checkbox"
                  aria-label={tenant.name}
                  checked={tenantIds.includes(tenant.id)}
                  onChange={(event) => toggle(tenant.id, event.target.checked)}
                />
              </label>
            ))}
            {matches.length > SHOWN && <p>{matches.length - SHOWN} more</p>}
          </div>
        )}
        {query.length >= 2 && !matches.length && <p className={styles.empty}>No matches</p>}
      </section>

      {applicants.length > 0 && (
        <section className={styles.group} aria-labelledby={`${id}applicants`}>
          <h3 className={styles.groupTitle} id={`${id}applicants`}>
            Applicants for this unit
          </h3>
          <ul className={styles.people}>
            {(all ? applicants : applicants.slice(0, FEW)).map((applicant) => {
              const { tenantId } = applicant;
              const person = <Person name={applicant.name} email={applicant.email} />;
              return (
                <li key={applicant.id}>
                  {tenantId ? (
                    <label className={styles.applicant}>
                      {person}
                      <input
                        type="checkbox"
                        aria-label={applicant.name}
                        checked={tenantIds.includes(tenantId)}
                        onChange={(event) => toggle(tenantId, event.target.checked)}
                      />
                    </label>
                  ) : (
                    <>
                      {person}
                      <span
                        className={cx(
                          'badge',
                          applicant.status === 'Approved' ? 'success' : 'info',
                        )}
                      >
                        {applicant.status}
                      </span>
                      {applicationLink(
                        'Review',
                        `Review ${applicant.name}'s application`,
                        applicant.id,
                      )}
                    </>
                  )}
                </li>
              );
            })}
            {!all && (
              <li>
                <button type="button" className={ws.textButton} onClick={() => setAll(true)}>
                  Show {applicants.length - FEW} more
                </button>
              </li>
            )}
          </ul>
        </section>
      )}

      <TextField
        label="Other occupants"
        value={draft.occupants}
        error={errors.occupants}
        shows="occupants"
        className={styles.group}
        onChange={(occupants) => update({ occupants })}
      />

      <section className={styles.group}>
        <h3 className={styles.groupTitle}>Landlord</h3>
        <TextField
          label="Name"
          value={draft.lessorName}
          error={errors.lessorName}
          shows="landlord_name owner_agent_name"
          onChange={(lessorName) => update({ lessorName })}
        />
        <TextField
          label="Address"
          value={draft.lessorAddress}
          error={errors.lessorAddress}
          shows="landlord_address owner_agent_address lessor_notice_address"
          onChange={(lessorAddress) => update({ lessorAddress })}
        />
        <div className={styles.row}>
          <TextField
            label="Phone"
            type="tel"
            value={draft.lessorPhone}
            shows="landlord_phone emergency_phone"
            onChange={(lessorPhone) => update({ lessorPhone })}
          />
          <TextField
            label="Email"
            type="email"
            value={draft.lessorEmail}
            error={errors.lessorEmail}
            shows="landlord_email"
            onChange={(lessorEmail) => update({ lessorEmail })}
          />
        </div>
      </section>
    </>
  );
}
