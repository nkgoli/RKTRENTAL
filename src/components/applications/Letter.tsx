import { contactParts } from '@/lib/company/core';
import { hello, type MailContent } from '@/lib/mail/layout';
import { Parts } from '../company/Letterhead';
import { cx } from '../ui/cx';
import styles from './decline.module.css';

/** What an applicant is going to read, or has read. What is still missing is a dash. */
export function Letter({ content, className }: { content: MailContent; className?: string }) {
  const { heading, text, parts = [], from, company } = content;
  return (
    // It can be longer than there is room for, and then the keyboard has to get to its end.
    <section className={cx(styles.letter, className)} aria-label="Letter" tabIndex={0}>
      <h3>{heading}</h3>
      <p>{hello(content)}</p>
      {text.map((words) => (
        <p key={words}>{words}</p>
      ))}
      {parts.map(({ heading: about, text: said = [], facts = [], list }) => (
        <div key={about}>
          <h4>{about}</h4>
          {said.map((words) => (
            <p key={words}>{words}</p>
          ))}
          {facts.length > 0 && (
            <dl>
              {facts.map(({ label, value }) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value || '–'}</dd>
                </div>
              ))}
            </dl>
          )}
          {list && (
            <ul>
              {(list.length ? list : ['']).map((words, index) => (
                <li key={index}>{words || '–'}</li>
              ))}
            </ul>
          )}
        </div>
      ))}
      <p>
        {from}
        {company &&
          contactParts(company).map((parts) => (
            <small key={parts[0]}>
              <Parts parts={parts} />
            </small>
          ))}
      </p>
    </section>
  );
}
