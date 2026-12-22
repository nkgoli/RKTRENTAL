'use client';

import { useRef, useState, type FormEvent } from 'react';
import styles from './invitations.module.css';
import { unitName } from '@/lib/properties/format';

async function post(url: string, body: unknown) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? 'Request failed. Reload to check its status.');
  return result;
}
function message(error: unknown) {
  return error instanceof Error
    ? error.message
    : 'Unable to complete the request. Reload to check its status.';
}
type PropertyOption = {
  id: string;
  name: string;
  units: { id: string; number: string; isImplicit: boolean }[];
};

export function CreateInvitationForm({
  properties,
  propertyId = '',
  unitId = '',
  requestKey,
  disabled,
  linksAvailable = true,
  cancelHref = '/applications',
}: {
  properties: PropertyOption[];
  propertyId?: string;
  unitId?: string;
  requestKey: string;
  disabled?: boolean;
  /** False when secure application links are not configured, so no link can be created. */
  linksAvailable?: boolean;
  cancelHref?: string;
}) {
  const [property, setProperty] = useState(propertyId);
  const [unit, setUnit] = useState(unitId);
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState('');
  const selectedProperty = properties.find((p) => p.id === property);
  const units = selectedProperty?.units ?? [];
  const selectedUnit = units.find((u) => u.id === unit);
  const home = selectedProperty
    ? `${selectedProperty.name} · ${
        selectedUnit
          ? selectedUnit.isImplicit
            ? 'Whole property'
            : unitName(selectedUnit.number)
          : 'choose a unit'
      }`
    : 'Choose a property and unit';
  const applicant =
    name.trim() || address.trim() ? [name.trim(), address.trim()].filter(Boolean).join(' · ') : '—';
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    const data = new FormData(event.currentTarget);
    try {
      const result = await post('/api/applications/invitations', {
        fullName: data.get('fullName'),
        email: data.get('email'),
        propertyId: property,
        unitId: unit,
        requestKey,
      });
      window.location.assign(result.href);
    } catch (e) {
      setError(message(e));
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <>
      <form
        onSubmit={submit}
        className={`card ${styles.formCard}`}
        aria-labelledby="invitation-create-title"
      >
        <div className={styles.cardHead}>
          <h2 id="invitation-create-title">Applicant and home</h2>
        </div>
        <div className={styles.fields}>
          <label className={styles.field}>
            Full name
            <input
              name="fullName"
              autoComplete="name"
              required
              minLength={2}
              maxLength={120}
              placeholder="e.g. Jordan Lee"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label className={styles.field}>
            Email address
            <input
              name="email"
              aria-label="Email address"
              aria-describedby="invitation-email-help"
              type="email"
              autoComplete="email"
              required
              maxLength={254}
              placeholder="jordan@example.com"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
            />
            <small id="invitation-email-help">One applicant per invitation.</small>
          </label>
          <div className={styles.fieldRow}>
            <label className={styles.field}>
              Property
              <select
                name="propertyId"
                required
                value={property}
                onChange={(e) => {
                  setProperty(e.target.value);
                  const options = properties.find((p) => p.id === e.target.value)?.units ?? [];
                  setUnit(options.length === 1 ? options[0].id : '');
                }}
              >
                <option value="">Choose a property</option>
                {properties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label className={styles.field}>
              Unit
              <select
                name="unitId"
                required
                value={unit}
                disabled={!property}
                onChange={(e) => setUnit(e.target.value)}
              >
                <option value="">Choose a unit</option>
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.isImplicit ? 'Whole property' : unitName(u.number)}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        <div className={styles.actions}>
          <a href={cancelHref} className="btn btn-secondary">
            Cancel
          </a>
          <button className="btn btn-primary" disabled={busy || disabled}>
            {busy ? 'Creating invitation…' : 'Create invitation & preview'}
          </button>
        </div>
      </form>
      <aside className={`card ${styles.formCard}`} aria-labelledby="invitation-preview-title">
        <div className={styles.cardHead}>
          <h2 id="invitation-preview-title">Invitation preview</h2>
        </div>
        <dl className={styles.summaryList}>
          <div>
            <dt>Applicant</dt>
            <dd>{applicant}</dd>
          </div>
          <div>
            <dt>Home</dt>
            <dd>{home}</dd>
          </div>
          <div>
            <dt>Private link</dt>
            <dd>{linksAvailable ? 'Not created yet · valid 7 days' : 'Unavailable'}</dd>
          </div>
          <div>
            <dt>Email status</dt>
            <dd>Not sent</dd>
          </div>
        </dl>
      </aside>
    </>
  );
}

export function InvitationDelivery({
  id,
  generation,
  requestKey,
  link,
  expired,
  submitted,
  archived,
  blocked,
  latestStatus,
}: {
  id: string;
  generation: number;
  requestKey: string;
  link?: string;
  expired: boolean;
  submitted: boolean;
  /** The property takes no more applications, and its links no longer open. */
  archived: boolean;
  blocked: boolean;
  latestStatus?: string;
}) {
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  async function send(intent: 'send' | 'renew') {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await post(`/api/applications/invitations/${id}`, { intent, generation, requestKey });
      window.location.reload();
    } catch (e) {
      setError(message(e));
      setBusy(false);
      pending.current = false;
    }
  }
  if (submitted) return null;
  if (archived)
    return <p className={styles.notice}>This property is archived, so the invitation is closed.</p>;
  return (
    <>
      {!expired && link && (
        <label className={styles.field}>
          Private application link
          <input
            aria-label="Private application link"
            readOnly
            value={link}
            onFocus={(e) => e.target.select()}
          />
          <small>Share only with this applicant.</small>
        </label>
      )}
      <div className={styles.actions}>
        {expired ? (
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || blocked}
            onClick={() => send('renew')}
          >
            {busy ? 'Renewing…' : 'Renew expired link'}
          </button>
        ) : (
          <>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || blocked || !link}
              onClick={() => send('send')}
            >
              {busy
                ? 'Recording email attempt…'
                : latestStatus === 'FAILED' || latestStatus === 'UNCONFIGURED'
                  ? 'Retry email'
                  : latestStatus === 'MOCK_RECORDED' || latestStatus === 'ACCEPTED'
                    ? 'Resend invitation email'
                    : 'Send invitation email'}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!link}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(link!);
                  setCopied(true);
                } catch {
                  setError('Select and copy the private link above.');
                }
              }}
            >
              Copy link
            </button>
          </>
        )}
      </div>
      {copied && <p role="status">Link copied.</p>}
      {blocked && (
        <p className={styles.notice}>
          {expired
            ? 'Email outcome unknown, so this link can’t be renewed. Ask your administrator to check the email provider.'
            : 'Email outcome unknown, so retries are blocked to avoid duplicates. You can still copy the link.'}
        </p>
      )}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
    </>
  );
}

export function ApplicantForm({
  token,
  name,
  email,
  saved,
}: {
  token: string;
  name: string;
  email: string;
  saved: boolean;
}) {
  const [fullName, setName] = useState(name);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(saved ? 'Your saved draft is ready to finish.' : '');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const intent =
      (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'save'
        ? 'save'
        : 'submit';
    if (intent === 'submit' && !confirmed) {
      setError('Confirm that your application details are accurate.');
      return;
    }
    pending.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await post('/api/applications/submit', { token, fullName, intent, confirmed });
      if (result.submitted) {
        window.location.reload();
        return;
      }
      setNotice('Draft saved. Return using this private link before it expires.');
    } catch (e) {
      setError(message(e));
    }
    pending.current = false;
    setBusy(false);
  }
  return (
    <form onSubmit={submit}>
      <div className={styles.fields}>
        <label className={styles.field}>
          Full name
          <input
            name="fullName"
            autoComplete="name"
            required
            minLength={2}
            maxLength={120}
            value={fullName}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className={styles.field}>
          Email address
          <input
            name="email"
            type="email"
            aria-label="Email address"
            aria-describedby="applicant-email-help"
            autoComplete="email"
            value={email}
            readOnly
          />
          <small id="applicant-email-help">Wrong address? Contact the property manager.</small>
        </label>
      </div>
      <label className={styles.check}>
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(e) => setConfirmed(e.target.checked)}
        />
        <span>
          I confirm these details are accurate and want to submit my application for this property
          and unit.
        </span>
      </label>
      <p className={styles.muted}>
        Submitting shares these details with the property manager. Screening requires separate
        authorization; this form does not authorize a credit or background check.
      </p>
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className={styles.notice}>
          {notice}
        </p>
      )}
      <div className={styles.actions}>
        <button className="btn btn-primary" name="intent" value="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Submit application'}
        </button>
        <button className="btn btn-secondary" name="intent" value="save" disabled={busy}>
          Save draft
        </button>
      </div>
    </form>
  );
}
