'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import {
  previewReminder,
  reconcileReminder,
  reminderHistory,
} from '@/app/(manager)/notifications/actions';
import { WayTo } from '@/components/shell/WayTo';
import { Alert, useToast } from '@/components/ui';
import { useChanged } from '@/components/ui/changed';
import { Dots } from '@/components/ui/Dots';
import { Steps } from '@/components/ui/Feedback';
import { newId } from '@/lib/new-id';
import { formatDate } from '@/lib/properties/format';
import {
  errorMessage,
  money,
  reasonOf,
  statusLabels,
  troublesOf,
  type Channel,
  type Channels,
  type Draft,
  type LeaseChoice,
  type Preview,
  type ReminderSnapshot,
} from './model';
import styles from './Reminders.module.css';
import { sendReminder } from './send';

type Message = { subject: string; body: string };
type Editor = { selected: string[]; messages: Record<string, Message> };
/** Only what was changed. The rest follows the balance and the contacts. */
type Edits = { selected?: string[]; messages?: Record<string, Partial<Message>> };
type Review = Preview & {
  /** One key goes out once, however often it is tried. */
  key: string;
  /** Asked, and it is to go out all the same. */
  again: boolean;
  said?: { tone: 'warning' | 'error'; text: string };
};

/**
 * Preselects the requested tenant while they are still eligible (never a co-tenant in their
 * place), otherwise the only eligible recipient.
 */
function initialEditor(snapshot: ReminderSnapshot, tenantId?: string): Editor {
  return {
    selected: tenantId
      ? snapshot.recipients.some((r) => r.tenantId === tenantId)
        ? [tenantId]
        : []
      : snapshot.recipients.length === 1
        ? [snapshot.recipients[0].tenantId]
        : [],
    messages: Object.fromEntries(
      snapshot.recipients.map((r) => [r.tenantId, { subject: r.subject, body: r.body }]),
    ),
  };
}

const STEPS = ['Balance', 'Message', 'Recipients', 'Confirm'];
const NO_HISTORY = 'The history could not be loaded. Try again.';

function ChargeSummary({ snapshot }: { snapshot: ReminderSnapshot }) {
  const fees = snapshot.charges
    .filter((c) => c.kind === 'LATE_FEE')
    .reduce((sum, c) => sum + c.outstandingCents, 0);
  return (
    <section className={styles.balance} aria-label="Overdue charges">
      <div className={styles.balanceHead}>
        <div>
          <p className={styles.balanceLabel}>Overdue</p>
          <strong>{money(snapshot.amountCents)}</strong>
        </div>
        <span className={styles.muted}>As of {formatDate(new Date(snapshot.asOf))}</span>
      </div>
      {fees > 0 && (
        <p>
          <Dots
            items={[
              `Rent and other charges ${money(snapshot.amountCents - fees)}`,
              `Assessed late fees ${money(fees)}`,
            ]}
          />
        </p>
      )}
      {snapshot.pendingCents > 0 && (
        <p className={styles.warning}>
          {money(snapshot.pendingCents)} pending payment · not yet settled or deducted.
        </p>
      )}
      <ul className={styles.charges}>
        {snapshot.charges.map((c) => (
          <li key={c.id}>
            <span>
              {c.kind === 'LATE_FEE'
                ? 'Assessed late fee'
                : c.kind === 'RENT'
                  ? 'Rent'
                  : c.kind === 'DEPOSIT'
                    ? 'Deposit'
                    : 'Other charge'}
              <small>Due {formatDate(new Date(c.dueDate))}</small>
            </span>
            <strong>{money(c.outstandingCents)} remaining</strong>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ReminderWorkspace({
  choices,
  channels,
  initialLeaseId,
  initialTenantId,
  fromRentRoll = false,
  historyFirst = false,
  lockedLeaseId,
}: {
  choices: LeaseChoice[];
  channels: Channels;
  /**
   * Review one lease only (the lease Rent ledger): the lease picker is hidden and the URL is left
   * alone. The lease must be in `choices`.
   */
  lockedLeaseId?: string;
  initialLeaseId?: string;
  /** The rent-roll row's tenant, preselected only when eligible for the chosen channel. */
  initialTenantId?: string;
  /** Opened from a rent-roll row menu, whose Late label may predate the current ledger. */
  fromRentRoll?: boolean;
  historyFirst?: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const overdue = choices.filter((c) => c.EMAIL.amountCents > 0);
  const [leaseId, setLeaseId] = useState(() =>
    lockedLeaseId
      ? choices.some((c) => c.id === lockedLeaseId)
        ? lockedLeaseId
        : ''
      : choices.some((c) => c.id === initialLeaseId)
        ? initialLeaseId!
        : overdue.length === 1
          ? overdue[0].id
          : choices.length === 1
            ? choices[0].id
            : '',
  );
  const [channel, setChannel] = useState<Channel>('EMAIL');
  const [edits, setEdits] = useState<Record<string, Edits>>({});
  const [preview, setPreview] = useState<Review | null>(null);
  const [busy, setBusy] = useState('');
  const lock = useRef(false);
  const [problem, setProblem] = useState('');
  const [history, setHistory] = useState<Preview[]>([]);
  const [historyLoading, setHistoryLoading] = useState(Boolean(leaseId));
  const [historyError, setHistoryError] = useState('');
  const previewButton = useRef<HTMLButtonElement>(null);
  const sendButton = useRef<HTMLButtonElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const historyHeading = useRef<HTMLHeadingElement>(null);
  const lease = choices.find((c) => c.id === leaseId);
  const snapshot = lease?.[channel];
  const editorKey = `${leaseId}:${channel}`;
  const first: Editor = snapshot
    ? initialEditor(snapshot, leaseId === initialLeaseId ? initialTenantId : undefined)
    : { selected: [], messages: {} };
  const { selected = first.selected, messages: written = {} } = edits[editorKey] ?? {};
  const editor: Editor = {
    selected: selected.filter((id) => first.messages[id]),
    messages: Object.fromEntries(
      Object.entries(first.messages).map(([id, message]) => [id, { ...message, ...written[id] }]),
    ),
  };
  const nameOf = (tenantId: string) =>
    lease?.tenants.find(({ id }) => id === tenantId)?.name ?? 'Tenant';
  const initialMissing = Boolean(initialLeaseId) && !choices.some((c) => c.id === initialLeaseId);
  const channelState = channels[channel];
  const blocked = Boolean(busy);

  const reviewed = preview?.id;
  useEffect(() => {
    if (reviewed) reviewHeading.current?.focus();
  }, [reviewed]);

  useEffect(() => {
    if (historyFirst && leaseId) historyHeading.current?.focus();
  }, [historyFirst, leaseId]);

  useChanged(leaseId, () => {
    setHistory([]);
    setHistoryError('');
    setHistoryLoading(Boolean(leaseId));
  });
  useEffect(() => {
    if (!leaseId) return;
    let active = true;
    reminderHistory(leaseId)
      .then((r) => {
        if (!active) return;
        if (r.ok) setHistory(r.value);
        else setHistoryError(errorMessage(r.error));
      })
      .catch(() => {
        if (active) setHistoryError(NO_HISTORY);
      })
      .finally(() => {
        if (active) setHistoryLoading(false);
      });
    return () => {
      active = false;
    };
  }, [leaseId]);

  const refreshHistory = useCallback(async () => {
    if (!leaseId) return;
    setHistoryLoading(true);
    try {
      const r = await reminderHistory(leaseId);
      if (r.ok) {
        setHistory(r.value);
        setHistoryError('');
      } else setHistoryError(errorMessage(r.error));
    } catch {
      setHistoryError(NO_HISTORY);
    } finally {
      setHistoryLoading(false);
    }
  }, [leaseId]);

  function edit(change: Edits) {
    setEdits((all) => ({ ...all, [editorKey]: { ...all[editorKey], ...change } }));
    setPreview(null);
    setProblem('');
  }
  const write = (tenantId: string, change: Partial<Message>) =>
    edit({ messages: { ...written, [tenantId]: { ...written[tenantId], ...change } } });

  /** The button that was pressed was waiting, or is gone: the focus goes on from there. */
  function goOn(to: RefObject<HTMLElement | null>, change: () => void) {
    flushSync(() => {
      setBusy('');
      change();
    });
    to.current?.focus();
  }
  const backToEdit = (text = '') =>
    goOn(previewButton, () => {
      setPreview(null);
      setProblem(text);
    });

  /** Discards this lease and channel's edits and any unsent preview; nothing is sent. */
  function cancelDraft() {
    setEdits((all) => ({ ...all, [editorKey]: {} }));
    backToEdit();
  }

  /** The messages name the balance: they are loaded anew, except what was written by hand. */
  function outdated(text = errorMessage('STALE_PREVIEW')) {
    backToEdit(text);
    router.refresh();
  }

  async function createPreview() {
    if (lock.current || !snapshot) return;
    lock.current = true;
    setBusy('preview');
    setProblem('');
    const draft: Draft = {
      recipients: snapshot.recipients
        .filter((r) => editor.selected.includes(r.tenantId))
        .map((r) => ({ tenantId: r.tenantId, ...editor.messages[r.tenantId] })),
    };
    const answer = await previewReminder(leaseId, channel, draft).catch(() => null);
    lock.current = false;
    if (!answer?.ok) return backToEdit(errorMessage(answer?.error));
    const { transport, amountCents } = answer.value.snapshot;
    if (transport && (transport === 'mock') !== (channelState.mode === 'sandbox'))
      return outdated('The setup for emails and texts has changed. Try again.');
    if (amountCents !== snapshot.amountCents) return outdated();
    setBusy('');
    setPreview({ ...answer.value, key: newId(), again: false });
  }

  async function send() {
    if (lock.current || !preview) return;
    lock.current = true;
    setBusy('send');
    const answer = await sendReminder({ previewId: preview.id, key: preview.key }, preview.again);
    lock.current = false;
    if ('sent' in answer) return tell(answer.sent);
    if ('refused' in answer && answer.stale)
      return outdated(
        new Date(preview.expiresAt) <= new Date()
          ? 'The preview has expired. Preview it again.'
          : undefined,
      );
    if ('asked' in answer)
      return goOn(sendButton, () =>
        setPreview({ ...preview, again: true, said: { tone: 'warning', text: answer.asked } }),
      );
    const text = 'refused' in answer ? answer.refused : answer.unanswered;
    goOn(sendButton, () => setPreview({ ...preview, said: { tone: 'error', text } }));
    await refreshHistory();
  }

  function tell(sent: Preview) {
    const attempts = sent.attempts ?? [];
    const troubles = troublesOf(attempts, nameOf);
    setHistory((all) => [sent, ...all.filter(({ id }) => id !== sent.id)]);
    if (troubles.length) {
      // The others got theirs.
      edit({ selected: troubles.map(({ tenantId }) => tenantId) });
      return backToEdit(troubles.map(({ text }) => text).join(' '));
    }
    const test = attempts.every(({ status }) => status === 'MOCK_RECORDED');
    toast.success(test ? 'Reminder recorded, not sent' : 'Reminder sent');
    goOn(historyHeading, () => setPreview(null));
  }

  async function checkStatus(attemptId: string) {
    if (lock.current) return;
    lock.current = true;
    setBusy(attemptId);
    try {
      const r = await reconcileReminder(attemptId);
      if (!r.ok) toast.error(errorMessage(r.error));
      await refreshHistory();
    } catch {
      toast.error('The status could not be checked. Try again.');
    } finally {
      lock.current = false;
      setBusy('');
    }
  }

  const step = preview ? 3 : editor.selected.length ? 2 : 1;
  const hasBalance = Boolean(snapshot && snapshot.amountCents > 0);

  return (
    <div className={styles.workspace}>
      {lockedLeaseId && !lease && (
        <p className={styles.muted}>This lease is not available for payment reminders.</p>
      )}
      {!lockedLeaseId && (
        <section className={`card ${styles.selection}`}>
          <label className={styles.field}>
            Lease
            <select
              value={leaseId}
              disabled={blocked}
              onChange={(e) => {
                setLeaseId(e.target.value);
                const url = new URL(window.location.href);
                if (e.target.value) url.searchParams.set('leaseId', e.target.value);
                else url.searchParams.delete('leaseId');
                window.history.replaceState(null, '', url);
                setPreview(null);
                setProblem('');
              }}
            >
              <option value="">
                Choose a lease{overdue.length > 1 ? ` · ${overdue.length} overdue` : ''}
              </option>
              {choices.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label} ·{' '}
                  {c.EMAIL.amountCents > 0
                    ? `${money(c.EMAIL.amountCents)} overdue`
                    : 'No overdue balance'}
                </option>
              ))}
            </select>
          </label>
          {initialMissing && (
            <p className={styles.warning} role="alert">
              The lease you opened is no longer available for reminders. Nothing was sent; choose
              another lease.
            </p>
          )}
          {fromRentRoll && lease && leaseId === initialLeaseId && (
            <p className={styles.muted}>
              Opened from the rent roll
              {initialTenantId && lease.tenants.some((t) => t.id === initialTenantId)
                ? ` for ${lease.tenants.find((t) => t.id === initialTenantId)!.name}`
                : ''}
              .
            </p>
          )}
          {!overdue.length && <p className={styles.good}>No overdue balances in this scope.</p>}
        </section>
      )}

      {lease && snapshot && (
        <div className={styles.columns} data-compose={hasBalance}>
          <div className={styles.summaryArea}>
            {hasBalance ? (
              <section className="card" aria-labelledby="reminder-balance-heading">
                <div className="card-header">
                  <div>
                    <h2 id="reminder-balance-heading">
                      Remind {lease.tenants.map((t) => t.name).join(' & ') || 'tenants'} about{' '}
                      {money(snapshot.amountCents)}
                    </h2>
                    <p className={styles.muted}>
                      <Dots items={lease.label} />
                    </p>
                  </div>
                </div>
                <ChargeSummary snapshot={snapshot} />
              </section>
            ) : (
              <section className="card">
                <div className="card-header">
                  <h2>All caught up</h2>
                </div>
                <p>No overdue balance for this lease.</p>
                {fromRentRoll && leaseId === initialLeaseId && (
                  <p>
                    The rent roll showed it as late; it may have been paid since the rent roll
                    loaded.
                  </p>
                )}
              </section>
            )}
          </div>
          {hasBalance && (
            <div className={styles.compose}>
              <>
                <section className="card" aria-labelledby="compose-heading">
                  <div className="card-header">
                    <h2 id="compose-heading">Compose reminder</h2>
                  </div>
                  <Steps steps={STEPS} current={step} />
                  <fieldset className={styles.channel} disabled={blocked}>
                    <legend>Delivery channel</legend>
                    {(['EMAIL', 'SMS'] as const).map((c) => (
                      <label key={c}>
                        <input
                          type="radio"
                          name="channel"
                          value={c}
                          checked={channel === c}
                          onChange={() => {
                            setChannel(c);
                            setPreview(null);
                            setProblem('');
                          }}
                        />
                        {c === 'EMAIL' ? 'Email' : 'Text message (SMS)'}
                      </label>
                    ))}
                  </fieldset>
                  <div
                    className={`alert ${channelState.mode === 'unavailable' ? 'error' : channelState.mode === 'sandbox' ? 'warning' : ''} ${styles.channelNote}`}
                  >
                    <strong>
                      {channelState.mode === 'sandbox'
                        ? 'Sandbox · not delivered'
                        : channelState.mode === 'unavailable'
                          ? 'Channel unavailable'
                          : 'Live channel'}
                    </strong>
                    {channelState.mode !== 'sandbox' && <p>{channelState.message}</p>}
                    {channelState.mode === 'unavailable' && (
                      <WayTo page="/integrations">
                        <Link href="/integrations#payment-reminders">Email and text setup</Link>
                      </WayTo>
                    )}
                  </div>
                  <fieldset className={styles.recipients} disabled={blocked}>
                    <legend>Recipients</legend>
                    {!snapshot.recipients.length && (
                      <p>
                        No eligible contacts. Choose another channel or update the tenant’s contact
                        details.
                      </p>
                    )}
                    {snapshot.recipients.map((r) => (
                      <label key={r.tenantId}>
                        <input
                          type="checkbox"
                          checked={editor.selected.includes(r.tenantId)}
                          onChange={(e) =>
                            edit({
                              selected: e.target.checked
                                ? [...editor.selected, r.tenantId]
                                : editor.selected.filter((id) => id !== r.tenantId),
                            })
                          }
                        />
                        <span>
                          <strong>{nameOf(r.tenantId)}</strong>
                          <small>{r.recipient}</small>
                        </span>
                      </label>
                    ))}
                  </fieldset>
                  {snapshot.excluded.length > 0 && (
                    <ul className={styles.excluded}>
                      {snapshot.excluded.map((e) => (
                        <li key={e.tenantId}>
                          {nameOf(e.tenantId)}:{' '}
                          {e.reason === 'OPTED_OUT'
                            ? 'opted out · ask the tenant to review their preferences; do not override consent'
                            : 'missing or invalid contact · update tenant details (SMS needs a +country code)'}
                          .{' '}
                          <WayTo page={`/tenants/${e.tenantId}`}>
                            <Link href={`/tenants/${e.tenantId}`}>Open tenant</Link>
                          </WayTo>
                        </li>
                      ))}
                    </ul>
                  )}
                  {snapshot.recipients
                    .filter((r) => editor.selected.includes(r.tenantId))
                    .map((r) => (
                      <div key={r.tenantId} className={styles.messageEditor}>
                        <h3>Message for {nameOf(r.tenantId)}</h3>
                        {channel === 'EMAIL' && (
                          <label className={styles.field}>
                            Subject
                            <input
                              required
                              maxLength={200}
                              value={editor.messages[r.tenantId].subject}
                              disabled={blocked}
                              onChange={(e) => write(r.tenantId, { subject: e.target.value })}
                            />
                          </label>
                        )}
                        <label className={styles.field}>
                          Message
                          <textarea
                            required
                            maxLength={2000}
                            rows={7}
                            value={editor.messages[r.tenantId].body}
                            disabled={blocked}
                            onChange={(e) => write(r.tenantId, { body: e.target.value })}
                          />
                          <small>
                            {editor.messages[r.tenantId].body.length}/2,000 characters
                            {channel === 'SMS' ? ' · long texts may use multiple SMS segments' : ''}
                          </small>
                        </label>
                      </div>
                    ))}
                  {problem && <Alert tone="error">{problem}</Alert>}
                  <div className={styles.actions}>
                    <button
                      ref={previewButton}
                      className="btn btn-primary"
                      onClick={createPreview}
                      disabled={
                        blocked ||
                        !editor.selected.length ||
                        channelState.mode === 'unavailable' ||
                        editor.selected.some(
                          (id) =>
                            !editor.messages[id]?.subject.trim() ||
                            !editor.messages[id]?.body.trim(),
                        )
                      }
                    >
                      {busy === 'preview' ? 'Preparing preview…' : 'Preview reminder'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={blocked}
                      onClick={cancelDraft}
                      aria-label="Cancel: discard edits to this draft"
                    >
                      Cancel
                    </button>
                  </div>
                </section>
                {preview && (
                  <section className={`card ${styles.review}`} aria-labelledby="review-heading">
                    <h2 ref={reviewHeading} tabIndex={-1} id="review-heading">
                      Confirm {channelState.mode === 'sandbox' ? 'sandbox ' : ''}reminder
                    </h2>
                    <dl className={styles.recap}>
                      <div>
                        <dt>Recipient</dt>
                        <dd>{preview.snapshot.recipients.map((r) => r.recipient).join(', ')}</dd>
                      </div>
                      <div>
                        <dt>Channel</dt>
                        <dd>{preview.channel === 'EMAIL' ? 'Email' : 'Text message (SMS)'}</dd>
                      </div>
                      <div>
                        <dt>Lease</dt>
                        <dd>{lease.label}</dd>
                      </div>
                      <div>
                        <dt>Balance quoted</dt>
                        <dd>{money(preview.snapshot.amountCents)}</dd>
                      </div>
                    </dl>
                    {preview.snapshot.recipients.map((r) => (
                      <article className={styles.messagePreview} key={r.tenantId}>
                        <p>
                          <strong>
                            {preview.channel === 'EMAIL' ? 'Email to' : 'SMS to'} {r.recipient}
                          </strong>
                        </p>
                        {preview.channel === 'EMAIL' && <h3>{r.subject}</h3>}
                        <p className={styles.messageBody}>{r.body}</p>
                      </article>
                    ))}
                    <details className={styles.quoted}>
                      <summary>Charges in the quoted balance</summary>
                      <ChargeSummary snapshot={preview.snapshot} />
                    </details>
                    {preview.said && <Alert tone={preview.said.tone}>{preview.said.text}</Alert>}
                    <div className={`${styles.actions} ${styles.confirmActions}`}>
                      <button
                        ref={sendButton}
                        className="btn btn-primary"
                        disabled={blocked}
                        onClick={send}
                      >
                        {busy === 'send'
                          ? 'Sending…'
                          : preview.said?.tone === 'error'
                            ? 'Try again'
                            : preview.again
                              ? 'Send again'
                              : channelState.mode === 'sandbox'
                                ? 'Record sandbox test · not delivered'
                                : `Send ${preview.channel === 'EMAIL' ? 'email' : 'text'} reminder`}
                      </button>
                      <button
                        className="btn btn-secondary"
                        disabled={blocked}
                        onClick={() => backToEdit()}
                      >
                        Back to edit
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        disabled={blocked}
                        onClick={cancelDraft}
                        aria-label="Cancel: discard this preview and draft"
                      >
                        Cancel
                      </button>
                    </div>
                  </section>
                )}
              </>
            </div>
          )}

          <section
            className={`card ${styles.history}`}
            id="reminder-history"
            aria-labelledby="history-heading"
          >
            <div className="card-header">
              <h2 ref={historyHeading} tabIndex={-1} id="history-heading">
                Reminder history
              </h2>
              <button
                className="btn btn-secondary btn-sm"
                disabled={historyLoading || Boolean(busy)}
                onClick={refreshHistory}
              >
                {historyLoading ? 'Loading…' : 'Refresh history'}
              </button>
            </div>
            {historyError ? (
              <p role="alert" className={styles.warning}>
                {historyError}
              </p>
            ) : historyLoading ? (
              <p role="status">Loading history…</p>
            ) : !history.length ? (
              <p className={styles.emptyHistory}>
                <svg
                  aria-hidden="true"
                  focusable="false"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                >
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 7v5l3 2" />
                </svg>
                No reminders yet.
              </p>
            ) : (
              <ol className={styles.historyList}>
                {history.map((p) => (
                  <li key={p.id}>
                    <div className={styles.historyMeta}>
                      <strong>{p.channel === 'EMAIL' ? 'Email' : 'Text message'}</strong>
                      <time dateTime={p.dispatchedAt ?? p.createdAt}>
                        {new Date(p.dispatchedAt ?? p.createdAt).toLocaleString()}
                      </time>
                    </div>
                    {p.attempts?.map((a) => (
                      <article className={styles.attempt} key={a.id}>
                        <strong
                          className={
                            ['FAILED', 'UNCERTAIN'].includes(a.status)
                              ? styles.warning
                              : a.status === 'DELIVERED'
                                ? styles.good
                                : ''
                          }
                        >
                          {statusLabels[a.status]}
                        </strong>
                        <p>{a.recipient}</p>
                        {reasonOf(a.errorCode) && (
                          <p className={styles.warning}>{reasonOf(a.errorCode)}</p>
                        )}
                        <details>
                          <summary>View recorded message</summary>
                          {p.channel === 'EMAIL' && <h3>{a.subject}</h3>}
                          <p className={styles.messageBody}>{a.body}</p>
                        </details>
                        {/* Only a text can be asked about later. */}
                        {a.provider === 'twilio' &&
                          a.providerId &&
                          ['UNCERTAIN', 'ACCEPTED'].includes(a.status) && (
                            <button
                              className="btn btn-secondary btn-sm"
                              disabled={blocked}
                              onClick={() => checkStatus(a.id)}
                            >
                              {busy === a.id ? 'Checking…' : 'Check status'}
                            </button>
                          )}
                      </article>
                    ))}
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
