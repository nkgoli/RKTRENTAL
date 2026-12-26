import { useId, type ReactNode } from 'react';
import type { Line, Statement } from '@/lib/deposits/core';
import type { Filed } from '@/lib/deposits/load';
import { fullDay } from '@/lib/homes/look';
import { formatMoney } from '@/lib/ledger/statement';
import look from '../look/look.module.css';
import { Icon } from '../shell/Icons';
import { Dots } from '../ui/Dots';
import styles from './deposit.module.css';

const plus = (cents: number) => (cents < 0 ? minus(-cents) : formatMoney(cents));
const minus = (cents: number) => `−${formatMoney(cents)}`;

/** One heading of the statement, with what can be done there. */
export function Part({
  title,
  tools,
  children,
}: {
  title: string;
  tools?: ReactNode;
  children?: ReactNode;
}) {
  const heading = useId();
  return (
    <section className={styles.part} aria-labelledby={heading}>
      <div className={styles.head}>
        <h2 id={heading}>{title}</h2>
        {tools && <div className={styles.tools}>{tools}</div>}
      </div>
      {children}
    </section>
  );
}

/** What it is, a word about it, and how much. */
function Row({ name, about, amount }: { name: ReactNode; about?: ReactNode; amount: string }) {
  return (
    <div className={styles.row}>
      <dt>
        {name}
        {about && <small>{about}</small>}
      </dt>
      <dd>{amount}</dd>
    </div>
  );
}

const linksTo = (files: readonly Filed[] = []) =>
  files.map(({ id, name }) => (
    <a key={id} href={`/api/files/${id}/preview`} target="_blank" rel="noreferrer">
      <Icon name="clip" size={14} />
      {name}
    </a>
  ));

/** What the landlord does with a statement before it is sent. */
export type Draft = {
  /** Beside the headings. */
  held?: ReactNode;
  unpaid?: ReactNode;
  deductions?: ReactNode;
  /** Of one line of what is held: its name, and what to say or do about it. */
  line: (line: Line) => { about?: ReactNode; form?: ReactNode } | null;
  /** Something that is typed below what is held. */
  typing?: ReactNode;
  open: (deductionId: string) => void;
};

/** A deposit statement, line by line, down to what goes back. */
export function Sheet({
  statement,
  files,
  sent,
  draft,
}: {
  statement: Statement;
  /** The receipts of each deduction. */
  files: Record<string, readonly Filed[]>;
  sent: boolean;
  draft?: Draft;
}) {
  const { held, unpaid, deductions, back, short } = statement;
  const total = short
    ? { name: 'Still owed', cents: short, mark: 'late' }
    : sent
      ? { name: 'Returned', cents: back, mark: back ? 'paid' : 'plain' }
      : { name: 'To return', cents: back, mark: back ? 'soon' : 'plain' };
  return (
    <div className={styles.sheet}>
      <Part title="Held" tools={draft?.held}>
        {held.length > 0 && (
          <dl>
            {held.map((line) => {
              const { about, form } = draft?.line(line) ?? {};
              return (
                form ?? (
                  <Row key={line.name} name={line.name} about={about} amount={plus(line.cents)} />
                )
              );
            })}
          </dl>
        )}
        {draft?.typing}
        {!held.length && !draft?.typing && <p className={look.mute}>Nothing</p>}
      </Part>
      {unpaid.length > 0 && (
        <Part title="Unpaid" tools={draft?.unpaid}>
          <dl>
            {unpaid.map(({ name, due, cents }, index) => (
              <Row
                key={index}
                name={name}
                about={due && `Due ${fullDay(due)}`}
                amount={minus(cents)}
              />
            ))}
          </dl>
        </Part>
      )}
      {(deductions.length > 0 || draft) && (
        <Part title="Deductions" tools={draft?.deductions}>
          {deductions.length > 0 ? (
            <dl>
              {deductions.map(({ id, what, room, cents }) => (
                <Row
                  key={id}
                  name={
                    draft ? (
                      <button type="button" onClick={() => draft.open(id)}>
                        {what}
                      </button>
                    ) : (
                      what
                    )
                  }
                  about={
                    (room || files[id]?.length > 0) && (
                      <Dots items={[room, ...linksTo(files[id])]} />
                    )
                  }
                  amount={minus(cents)}
                />
              ))}
            </dl>
          ) : (
            <p className={look.mute}>None</p>
          )}
        </Part>
      )}
      <p className={styles.total} data-mark={total.mark}>
        <span>{total.name}</span>
        <b>{formatMoney(total.cents)}</b>
      </p>
    </div>
  );
}
