import type { ReactNode } from 'react';
import { FileRow } from '@/components/ui';
import { formatBytes, formatDate } from '@/lib/properties/format';
import { dateIn } from '@/lib/reader-day';
import { kindLabel } from '@/lib/storage/kinds';

type FileItem = {
  id: string;
  name: string;
  kind: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: Date;
  isCover?: boolean;
  caption?: string | null;
};

export const previewUrl = (id: string) => `/api/files/${id}/preview`;
export const downloadUrl = (id: string) => `/api/files/${id}/download`;

/** A photo tile. HEIC can't render in most browsers, so it falls back to the caption. */
export function PhotoImage({
  photo,
  wide,
  style,
}: {
  photo: FileItem;
  wide?: boolean;
  style?: React.CSSProperties;
}) {
  return (
    <div className={wide ? 'photo wide' : 'photo'} style={style}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={previewUrl(photo.id)}
        alt={photo.caption ?? photo.name}
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          objectFit: 'cover',
        }}
      />
      <span className="caption">
        {photo.isCover ? 'Cover · ' : ''}
        {photo.caption ?? photo.name}
      </span>
    </div>
  );
}

export function fileKind(mime: string): 'pdf' | 'img' | 'doc' {
  if (mime === 'application/pdf') return 'pdf';
  if (mime.startsWith('image/')) return 'img';
  return 'doc';
}

export function FileList<File extends FileItem>({
  files,
  zone,
  empty,
  menu,
}: {
  files: File[];
  /** Of whoever reads when they were uploaded. */
  zone?: string;
  empty: string;
  menu?: (file: File) => ReactNode;
}) {
  if (!files.length) {
    return (
      <p className="muted" style={{ fontSize: 13, padding: '4px 0' }}>
        {empty}
      </p>
    );
  }
  return (
    <>
      {files.map((f) => (
        <FileRow
          key={f.id}
          kind={fileKind(f.mimeType)}
          name={f.name}
          meta={[
            kindLabel(f.kind),
            formatDate(dateIn(zone, f.createdAt)),
            formatBytes(f.sizeBytes),
          ].join(' · ')}
          action={
            <div className="row-end">
              <a className="btn btn-sm btn-secondary" href={downloadUrl(f.id)}>
                Download
              </a>
              {menu?.(f)}
            </div>
          }
        />
      ))}
    </>
  );
}
