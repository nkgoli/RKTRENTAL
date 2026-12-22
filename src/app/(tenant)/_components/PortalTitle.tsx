import type { ComponentProps } from 'react';
import { HomeArt, type HomeKind } from '@/components/art/HomeArt';
import { Icon } from '@/components/shell/Icons';
import styles from '../portal.module.css';

type Mark =
  | { icon: ComponentProps<typeof Icon>['name']; home?: never }
  | { icon?: never; home: { seed: string; kind: HomeKind } };

/** The top of every tenant page: its picture, its name and the home it is about. */
export function PortalTitle({
  title,
  detail,
  icon,
  home,
}: { title: string; detail?: string } & Mark) {
  return (
    <header className={styles.title}>
      <span className="topbar-tile" data-home={home ? '' : undefined} aria-hidden="true">
        {home ? <HomeArt {...home} /> : <Icon name={icon} />}
      </span>
      <div>
        <h1>{title}</h1>
        {detail && <p>{detail}</p>}
      </div>
    </header>
  );
}
