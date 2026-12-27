import { FileLinks } from './FileLinks';
import styles from './signing.module.css';

type LeaseFile = { id: string; name: string; mimeType: string };

/** What a browser shows by itself. The others can be downloaded. */
const PICTURES = ['image/jpeg', 'image/png'];

/** A lease that is there as files only: every page of it, one below the other. */
export function LeasePapers({ files }: { files: LeaseFile[] }) {
  return (
    <div className={styles.papers}>
      {files.map(({ id, name, mimeType }) => {
        const source = `/api/files/${encodeURIComponent(id)}/preview`;
        return (
          <figure key={id}>
            <figcaption>
              <span>{name}</span>
              <FileLinks id={id} name={name} mimeType={mimeType} />
            </figcaption>
            {mimeType === 'application/pdf' && (
              // Only its pages, as wide as there is room: the links above do the rest.
              <iframe
                src={`${source}#toolbar=0&navpanes=0&view=FitH`}
                title={name}
                loading="lazy"
              />
            )}
            {PICTURES.includes(mimeType) && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={source} alt={name} loading="lazy" />
            )}
          </figure>
        );
      })}
    </div>
  );
}
