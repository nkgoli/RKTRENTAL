import { homeKind } from '@/components/art/HomeArt';
import { Cover } from '@/components/ui';
import styles from './hero.module.css';

export type CoverSource = {
  unitCount: number;
  coverPhotoId: string | null;
  /** The property's id: its drawing keeps the same colours everywhere. */
  id?: string;
};

export function coverSrcFor(property: Pick<CoverSource, 'coverPhotoId'>) {
  return property.coverPhotoId ? `/api/files/${property.coverPhotoId}/preview` : undefined;
}

/** Small property cover for tables and compact lists. */
export function MiniCover({ cover }: { cover?: CoverSource }) {
  return (
    <span className={styles.mini} aria-hidden="true">
      <Cover
        kind={cover ? homeKind(cover.unitCount) : 'apartment'}
        src={cover ? coverSrcFor(cover) : undefined}
        seed={cover?.id}
      />
    </span>
  );
}
