import type { ReactNode } from 'react';
import { fitted, isKnown, needsName, type Company, type Logo as Picture } from '@/lib/company/core';
import styles from './company.module.css';

/** A company's logo, no larger than there is room for. */
export function Logo({
  logo,
  alt = '',
  width,
  height,
}: {
  logo: Picture;
  /** For where its name isn't beside it. */
  alt?: string;
  width: number;
  height: number;
}) {
  // It is stored as small as it is ever shown.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={logo.href} alt={alt} {...fitted(logo, { width, height })} />;
}

/** Its logo, with the name beside one that is only a sign, or else its name alone. */
export function Mark({ company: { name, logo } }: { company: Pick<Company, 'name' | 'logo'> }) {
  if (!logo) return name;
  const named = needsName(logo);
  return (
    <span className={styles.mark}>
      <Logo logo={logo} alt={named ? '' : name} width={200} height={40} />
      {named && <span>{name}</span>}
    </span>
  );
}

/** The company in place of the app, for somebody it has asked here. */
export const Brand = ({ company, children }: { company?: Company | null; children: ReactNode }) =>
  company && isKnown(company) ? <Mark company={company} /> : children;
