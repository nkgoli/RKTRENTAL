import { Glyph } from '@/components/lease-builder/icons';
import styles from './template-editor.module.css';

/** The law behind a value or a clause. */
export const SourceLink = ({
  cite,
  url,
  className,
}: {
  cite: string;
  url: string;
  className?: string;
}) => (
  <a href={url} target="_blank" rel="noreferrer" className={className}>
    {cite}
    <Glyph name="external" />
    <span className={styles.srOnly}> (opens in a new tab)</span>
  </a>
);
