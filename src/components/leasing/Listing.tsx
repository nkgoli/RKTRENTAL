'use client';

import { shortDay } from '@/lib/homes/look';
import { adText, listingHref } from '@/lib/listings/core';
import type { OpenListing } from '@/lib/listings/offered';
import type { Question } from '@/lib/listings/questions';
import { callTo } from '@/lib/phone';
import { initials } from '@/lib/properties/format';
import look from '../look/look.module.css';
import { Icon } from '../shell/Icons';
import { useToast } from '../ui';
import { copyText } from '../ui/copy';
import { cx } from '../ui/cx';
import type { Deeds } from './deeds';
import styles from './listing.module.css';

/** The page of a home that everybody can open. */
export function Listing({
  unit,
  listing: { since, landlord, home },
  today,
  deeds,
  edit,
}: {
  unit: string;
  listing: OpenListing;
  today: string;
  deeds: Deeds;
  edit: () => void;
}) {
  const toast = useToast();
  const href = listingHref(landlord, home.slug);
  const copy = async (what: 'link' | 'ad') => {
    const url = `${window.location.origin}${href}`;
    if (await copyText(what === 'link' ? url : adText(home, url, today)))
      toast.success(what === 'link' ? 'Link copied' : 'Ad copied');
    else toast.error(`The ${what} could not be copied.`);
  };
  return (
    <section className={look.sec}>
      <div className={look.head}>
        <h2>Listing</h2>
        <span className={look.mute}>{`Since ${shortDay(since, today)}`}</span>
      </div>
      <div className={look.files}>
        <button type="button" className={look.text} onClick={() => copy('link')}>
          Copy link
        </button>
        <button type="button" className={look.text} onClick={() => copy('ad')}>
          Copy ad
        </button>
        <a className={look.text} href={href} target="_blank">
          View
        </a>
        <button type="button" className={look.text} onClick={edit}>
          Edit
        </button>
        <button
          type="button"
          className={look.text}
          disabled={deeds.doing === unit}
          onClick={() => deeds.close(unit)}
        >
          Close
        </button>
      </div>
    </section>
  );
}

/** An email that answers a question, with the question below it. */
const reply = ({ email, text }: Question, home: string) => {
  const said = ['', '', ...text.split('\n').map((line) => `> ${line}`)].join('\r\n');
  const to = encodeURIComponent(email).replace('%40', '@');
  return `mailto:${to}?subject=${encodeURIComponent(`Re: ${home}`)}&body=${encodeURIComponent(said)}`;
};

/** What people want to know who saw the listing. */
export function Questions({
  questions,
  home,
  today,
  deeds,
  invite,
}: {
  questions: Question[];
  /** What the home goes by for them. */
  home: string;
  today: string;
  deeds: Deeds;
  invite: (question: Question) => void;
}) {
  return (
    <section className={look.sec}>
      <h2>Questions</h2>
      {questions.map((question) => {
        const { id, name, email, phone, text, asked, answered } = question;
        return (
          <div key={id} className={cx(styles.question, answered && styles.over)}>
            <div className={look.person}>
              <span className={look.face} aria-hidden="true">
                {initials(name)}
              </span>
              <span>
                <b>{name}</b>
                <small>{`${shortDay(asked, today)} · ${email}`}</small>
              </span>
              {phone && (
                <a className={look.ghost} aria-label={`Call ${name}`} href={callTo(phone)}>
                  <Icon name="phone" size={20} />
                </a>
              )}
            </div>
            <p>{text}</p>
            <div className={look.files}>
              <a
                className={look.text}
                href={reply(question, home)}
                onClick={() => {
                  if (!answered) void deeds.settle(question);
                }}
              >
                Reply
              </a>
              <button type="button" className={look.text} onClick={() => invite(question)}>
                Invite
              </button>
              <button
                type="button"
                className={look.text}
                // The keyboard stays on it: what it does can be taken back at once.
                aria-busy={deeds.doing === id}
                onClick={() => (answered ? deeds.reopen(question) : deeds.settle(question))}
              >
                {answered ? 'Not answered' : 'Answered'}
              </button>
              <button
                type="button"
                className={look.text}
                disabled={deeds.doing === id}
                onClick={() => deeds.forget(question)}
              >
                Remove
              </button>
            </div>
          </div>
        );
      })}
    </section>
  );
}
