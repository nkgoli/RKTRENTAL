import styles from './signing.module.css';

const canPreview = (mimeType: string) =>
  mimeType === 'application/pdf' || mimeType.startsWith('image/');

export function FileLinks({ id, name, mimeType }: { id: string; name: string; mimeType: string }) {
  const file = `/api/files/${encodeURIComponent(id)}`;
  return (
    <span className={styles.fileLinks}>
      {canPreview(mimeType) && (
        <a
          href={`${file}/preview`}
          target="_blank"
          rel="noreferrer"
          aria-label={`Preview ${name} (opens in a new tab)`}
        >
          Preview
        </a>
      )}
      <a href={`${file}/download`} aria-label={`Download ${name}`}>
        Download
      </a>
    </span>
  );
}
