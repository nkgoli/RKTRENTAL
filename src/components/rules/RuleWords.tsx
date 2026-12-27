import type { RuleText } from '@/lib/rules/core';
import look from '../look/look.module.css';
import styles from './rules.module.css';

/** A browser shows these by itself. The others are downloaded. */
const opens = (mimeType: string) => mimeType === 'application/pdf' || mimeType.startsWith('image/');

/** What a rule says, and the files that go with it. */
export const RuleWords = ({ text, files }: Pick<RuleText, 'text' | 'files'>) => (
  <>
    {text && <p className={styles.words}>{text}</p>}
    {files.length > 0 && (
      <div className={look.files}>
        {files.map(({ id, name, mimeType }) => (
          <a
            key={id}
            className={look.text}
            href={`/api/files/${id}/${opens(mimeType) ? 'preview' : 'download'}`}
            target="_blank"
            rel="noreferrer"
          >
            {name}
          </a>
        ))}
      </div>
    )}
  </>
);
