'use client';

import { useCallback, useState, type ReactNode } from 'react';
import { AT_WORD } from '@/lib/condition/core';
import { ADDRESS_LENGTH, howPaid, INTEREST, type Statement } from '@/lib/deposits/core';
import type { DepositView } from '@/lib/deposits/load';
import { fullDay } from '@/lib/homes/look';
import { formatMoney } from '@/lib/ledger/statement';
import { LocalTime } from '../lease-document/LocalTime';
import { useAct } from '../look/act';
import { useLive } from '../look/live';
import look from '../look/look.module.css';
import { Words } from '../look/Words';
import { typed } from '../returns/fields';
import { Icon } from '../shell/Icons';
import { ConfirmDialog, useToast } from '../ui';
import {
  loadDepositAction,
  reopenStatementAction,
  saveAmountAction,
  saveForwardingAction,
  saveOwnAddressAction,
} from './actions';
import { DeductionDialog } from './DeductionDialog';
import styles from './deposit.module.css';
import { SendDialog } from './SendDialog';
import { Sheet, type Draft } from './Sheet';

type Typing = 'held' | 'interest' | 'theirs' | 'own' | null;

/** The statement of one deposit for the landlord: put together, sent, and kept as it was. */
export function Deposit({ view: given }: { view: DepositView }) {
  const toast = useToast();
  const { leaseId } = given;
  const [view, reload] = useLive(
    given,
    useCallback(async () => {
      const now = await loadDepositAction(leaseId);
      if (!now) throw new Error('This statement is gone.');
      return now;
    }, [leaseId]),
  );
  const [act, pending] = useAct(reload);
  const [typing, setTyping] = useState<Typing>(null);
  const [open, setOpen] = useState<{ deduction: string | null } | 'send' | 'reopen' | null>(null);
  const { statement, about, sent, letter, byEmail } = view;
  const files = Object.fromEntries(Object.entries(about).map(([id, one]) => [id, one.files]));
  const done = () => setTyping(null);

  const amount = (which: 'held' | 'interest', label: string, cents: number) => (
    <Words
      key={which}
      className={styles.words}
      label={label}
      value={typed(cents || null)}
      amount
      required={false}
      pending={pending}
      save={(text) => act(() => saveAmountAction(leaseId, which, text), done)}
      cancel={done}
    />
  );
  const edit = (what: Exclude<Typing, null>, label: string, words = 'Edit') => (
    <button type="button" aria-label={label} onClick={() => setTyping(what)}>
      {words}
    </button>
  );
  const draft: Draft = {
    held: !view.interestCents && typing !== 'interest' && (
      <button type="button" className={look.text} onClick={() => setTyping('interest')}>
        Add interest
      </button>
    ),
    line: ({ name, cents, of }) => {
      if (name === INTEREST)
        return typing === 'interest'
          ? { form: amount('interest', INTEREST, cents) }
          : { about: edit('interest', 'Edit the interest') };
      // What was asked for, but never came in.
      if (of)
        return {
          about: (
            <>
              {`Of ${formatMoney(of)} `}
              <a href={`/leases/${leaseId}/ledger?record=1`}>Record payment</a>
            </>
          ),
        };
      if (!view.typed || cents < 0) return null;
      return typing === 'held'
        ? { form: amount('held', name, cents) }
        : { about: edit('held', 'Edit the deposit') };
    },
    typing: typing === 'interest' && !view.interestCents && amount('interest', INTEREST, 0),
    unpaid: (
      <a className={look.text} href={`/leases/${leaseId}/ledger`}>
        Ledger
      </a>
    ),
    deductions: (
      <>
        {view.rooms.length > 0 && (
          <a
            className={look.text}
            href={`/leases/${leaseId}/condition?at=${AT_WORD.MOVE_OUT}`}
            aria-label="Move-out photos"
          >
            Photos
          </a>
        )}
        <button
          type="button"
          className="btn btn-secondary"
          aria-label="Add a deduction"
          onClick={() => setOpen({ deduction: null })}
        >
          <Icon name="plus" size={18} />
          Add
        </button>
      </>
    ),
    open: (deduction) => setOpen({ deduction }),
  };
  const chosen = open !== null && typeof open === 'object' ? open.deduction : null;

  return (
    <div className={styles.page}>
      <div className={styles.body}>
        <Sheet
          statement={statement}
          files={files}
          sent={Boolean(sent)}
          draft={sent ? undefined : draft}
        />
        <section className={styles.side} aria-label="Statement">
          <dl>
            {sent ? (
              <>
                <Fact name="Sent">
                  <LocalTime value={sent.on} dateOnly />
                  <small>{sent.by}</small>
                </Fact>
                <Paid statement={statement} />
                {byEmail.length > 0 && (
                  <Fact name="By email">
                    {byEmail.map(({ name, problem }, index) => (
                      <span key={index}>
                        {index > 0 && ', '}
                        {name}
                        {problem && <small className={styles.wrong}>{problem}</small>}
                      </span>
                    ))}
                  </Fact>
                )}
                {letter && <Fact name={letter.how}>{letter.to.join(', ')}</Fact>}
              </>
            ) : (
              view.due && (
                <Fact name="Return by">
                  <span className={view.due.past ? styles.wrong : undefined}>
                    {fullDay(view.due.on)}
                  </span>
                  <small>{view.due.within}</small>
                </Fact>
              )
            )}
          </dl>
          <Where
            title={sent ? 'Sent to' : 'Send to'}
            address={statement.sendTo ?? statement.address}
            about={
              view.told ? (
                <>
                  {view.told.by}, <LocalTime value={view.told.on} dateOnly />
                </>
              ) : (
                !statement.sendTo && !sent && 'No new address yet'
              )
            }
            label="New address"
            value={statement.sendTo}
            typing={typing === 'theirs'}
            pending={pending}
            open={sent ? undefined : () => setTyping('theirs')}
            save={(text) => act(() => saveForwardingAction(leaseId, text), done)}
            cancel={done}
          />
          <Where
            title="Your address"
            address={statement.replyTo}
            label="Your address"
            value={statement.replyTo}
            typing={typing === 'own'}
            pending={pending}
            open={sent ? undefined : () => setTyping('own')}
            save={(text) => act(() => saveOwnAddressAction(leaseId, text), done)}
            cancel={done}
          />
          <div className={styles.do}>
            {sent ? (
              <>
                {sent.letter && (
                  <a
                    className={letter ? 'btn btn-primary' : 'btn btn-secondary'}
                    href={`/api/files/${sent.letter}/preview`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {letter ? 'Print letter' : 'Letter'}
                  </a>
                )}
                <button type="button" className="btn btn-ghost" onClick={() => setOpen('reopen')}>
                  Reopen
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={pending || view.problem !== null}
                  onClick={() => setOpen('send')}
                >
                  Send
                </button>
                <a
                  className="btn btn-secondary"
                  href={`/api/deposits/${leaseId}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Preview
                </a>
                {view.problem && <p className={look.mute}>{view.problem}</p>}
              </>
            )}
          </div>
        </section>
      </div>
      {open !== null && typeof open === 'object' && (
        <DeductionDialog
          key={chosen}
          leaseId={leaseId}
          deduction={statement.deductions.find(({ id }) => id === chosen)}
          about={chosen === null ? undefined : about[chosen]}
          rooms={view.rooms}
          reload={reload}
          onClose={() => setOpen(null)}
        />
      )}
      {open === 'send' && (
        <SendDialog
          view={view}
          reload={reload}
          onSent={async () => {
            setOpen(null);
            toast.success('Statement sent');
            await reload();
          }}
          onClose={() => setOpen(null)}
        />
      )}
      <ConfirmDialog
        open={open === 'reopen'}
        onClose={() => setOpen(null)}
        title="Reopen this statement?"
        description="The deposit is held again until you send a new one."
        confirmLabel="Reopen"
        tone="primary"
        pending={pending}
        onConfirm={() =>
          act(
            () => reopenStatementAction(leaseId),
            () => {
              setOpen(null);
              toast.success('Statement reopened');
            },
          )
        }
      />
    </div>
  );
}

export function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** How it went back. */
export const Paid = ({ statement: { paid } }: { statement: Statement }) =>
  paid && (
    <Fact name="Returned">
      {howPaid(paid)}
      <small>{fullDay(paid.on)}</small>
    </Fact>
  );

/** An address, and the form for it in its place. */
export function Where({
  title,
  address,
  about,
  label,
  value,
  typing,
  pending,
  open,
  save,
  cancel,
}: {
  title: string;
  address: string | null;
  about?: ReactNode;
  label: string;
  /** What was typed before. */
  value: string | null;
  typing: boolean;
  pending: boolean;
  /** Missing where it can't be changed any more. */
  open?: () => void;
  save: (address: string) => void;
  cancel?: () => void;
}) {
  if (!open && !address) return null;
  return (
    <div className={styles.where}>
      <div className={look.head}>
        <h2>{title}</h2>
        {open && !typing && (
          <button
            type="button"
            className={look.text}
            aria-label={`${value ? 'Edit' : 'Add'}: ${label}`}
            onClick={open}
          >
            {value ? 'Edit' : 'Add'}
          </button>
        )}
      </div>
      {typing ? (
        <Words
          className={styles.words}
          label={label}
          value={value ?? ''}
          lines={3}
          maxLength={ADDRESS_LENGTH}
          required={false}
          pending={pending}
          save={save}
          cancel={cancel}
        />
      ) : (
        <>
          {address && <address>{address}</address>}
          {about && <small>{about}</small>}
        </>
      )}
    </div>
  );
}
