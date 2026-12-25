import { Icon } from '@/components/shell/Icons';
import styles from './workspace.module.css';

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
    <Icon name="external" size={12} />
    <span className={styles.srOnly}> (opens in a new tab)</span>
  </a>
);
