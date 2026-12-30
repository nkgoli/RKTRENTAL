import { Fragment } from 'react';
import type { Company } from '@/lib/company/core';
import styles from './company.module.css';
import { Logo } from './Logo';

/** Words that only break inside a part where that has no room on a line of its own. */
export const Parts = ({ parts }: { parts: string[] }) =>
  parts.map((part, index) => (
    <Fragment key={index}>
      {index > 0 && ' '}
      <span className={styles.part}>{part}</span>
    </Fragment>
  ));

/** What a letter begins with: the logo on the left, and how to reach the company on the right. */
export function Letterhead({ company }: { company: Company }) {
  const { name, address, phone, email, logo } = company;
  return (
    <div className={styles.letterhead}>
      {logo ? <Logo logo={logo} width={200} height={56} /> : <b>{name}</b>}
      <address>
        {logo && <strong>{name}</strong>}
        {address && <span>{address}</span>}
        {phone && <span>{phone}</span>}
        {email && <span>{email}</span>}
      </address>
    </div>
  );
}
