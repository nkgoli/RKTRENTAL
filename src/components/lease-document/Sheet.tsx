import type { ReactNode } from 'react';
import { cx } from '@/components/ui/cx';
import { splitWording } from '@/lib/lease-create/fields';
import { SECTIONS, type TemplateItem, type TemplateSection } from '@/lib/lease-create/templates';
import { LocalTime } from './LocalTime';
import styles from './document.module.css';

export const SECTION_TITLES: Record<TemplateSection, string> = {
  CLAUSE: 'Terms',
  RULE: 'House rules',
  DISCLOSURE: 'Disclosures',
};

/** The page a lease is written, reviewed and signed on. */
export function Sheet({
  title = 'Residential lease',
  children,
  className,
  headingLevel: Heading = 'h2',
}: {
  title?: string;
  children: ReactNode;
  className?: string;
  headingLevel?: 'h1' | 'h2';
}) {
  return (
    <article className={cx(styles.sheet, className)}>
      <Heading className={styles.sheetTitle}>{title}</Heading>
      {children}
    </article>
  );
}

export function SheetSection({
  title,
  children,
  className,
  headingLevel: Heading = 'h3',
}: {
  title: string;
  children: ReactNode;
  className?: string;
  headingLevel?: 'h2' | 'h3';
}) {
  return (
    <section className={cx(styles.section, className)}>
      <Heading className={styles.sectionTitle}>{title}</Heading>
      {children}
    </section>
  );
}

/** Wording to read. A field that has no value yet is shown by its name. */
export function Wording({
  children,
  blank,
  bold,
}: {
  children: string;
  blank?: (key: string) => ReactNode;
  bold?: boolean;
}) {
  return (
    <p className={styles.wording} data-bold={bold || undefined}>
      {splitWording(children).map((part, index) =>
        'text' in part ? part.text : <span key={index}>{blank?.(part.key) ?? part.key}</span>,
      )}
    </p>
  );
}

/** One numbered clause. `aside` holds a small tag or control at the end of the title row. */
export function Clause({
  number,
  title,
  aside,
  children,
  id,
  on,
}: {
  number: number;
  title: string;
  aside?: ReactNode;
  children: ReactNode;
  /** Lets an outline find the clause. */
  id?: string;
  /** Marks the clause something else on the screen is about. */
  on?: boolean;
}) {
  return (
    <section className={styles.clause} data-clause={id} data-on={on || undefined}>
      <span className={styles.number} aria-hidden="true">
        {number}.
      </span>
      <header className={styles.clauseHead}>
        <h4 className={styles.clauseTitle}>{title}</h4>
        {aside}
      </header>
      <div className={styles.clauseBody}>{children}</div>
    </section>
  );
}

/** Label and value pairs in the order they are read. Empty values are left out. */
export function Facts({ items, label }: { items: [string, ReactNode][]; label?: string }) {
  const shown = items.filter(([, value]) => value !== null && value !== undefined && value !== '');
  return (
    <dl className={styles.facts} aria-label={label}>
      {shown.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The terms that apply, by section, numbered the way the signed lease numbers them. */
export function TermsView<
  T extends Pick<TemplateItem, 'id' | 'section' | 'title' | 'body' | 'bold'>,
>({
  terms,
  blank,
  aside,
  on,
}: {
  terms: T[];
  /** How a field still in the wording is shown. */
  blank?: (key: string) => ReactNode;
  aside?: (term: T) => ReactNode;
  /** The clause to mark. */
  on?: string | null;
}) {
  return SECTIONS.map((section) => {
    const list = terms.filter((term) => term.section === section);
    if (!list.length) return null;
    return (
      <SheetSection key={section} title={SECTION_TITLES[section]}>
        {list.map((term, index) => (
          <Clause
            key={term.id}
            id={term.id}
            number={index + 1}
            title={term.title}
            aside={aside?.(term)}
            on={term.id === on}
          >
            <Wording blank={blank} bold={term.bold}>
              {term.body}
            </Wording>
          </Clause>
        ))}
      </SheetSection>
    );
  });
}

export type SheetSigner = {
  role: string;
  name: string;
  /** What they typed to sign, or are typing now. */
  signature?: string | null;
  signedAt?: string | null;
};

/** Where each person signs, and who has. */
export function SignatureLines({ signers }: { signers: SheetSigner[] }) {
  return (
    <SheetSection title="Signatures">
      <ul className={styles.signatures}>
        {signers.map((signer, index) => (
          <li key={index}>
            <span className={styles.signatureLine} data-signed={signer.signedAt ? '' : undefined}>
              {signer.signature}
            </span>
            <strong>{signer.name}</strong>
            <span>
              {signer.role}
              {signer.signedAt && (
                <>
                  {' · '}
                  <LocalTime value={signer.signedAt} />
                </>
              )}
            </span>
          </li>
        ))}
      </ul>
    </SheetSection>
  );
}
