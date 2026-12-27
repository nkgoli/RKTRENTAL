'use client';

import { FileChooser, type ChosenFile } from './FileChooser';

/** A file that belongs to a lease, chosen before the lease itself is saved. */
export type LeaseFile = ChosenFile;

/** The signed lease: one file, or a photo of each page. */
export const LeaseFiles = (props: {
  files: readonly LeaseFile[];
  choose: (files: LeaseFile[]) => void;
  /** What is wrong with having none. */
  error?: string;
}) => <FileChooser label="Upload lease" {...props} />;

const NOT_SENT = 'This file could not be uploaded.';

/** Why a file did not go up; nothing once it is there. */
async function send(leaseId: string, file: File): Promise<string | undefined> {
  const body = new FormData();
  body.set('file', file);
  body.set('targetType', 'lease');
  body.set('targetId', leaseId);
  body.set('kind', 'LEASE');
  try {
    const answer = await fetch('/api/files', { method: 'POST', body });
    if (answer.ok) return undefined;
    const { error } = (await answer.json()) as { error?: unknown };
    return typeof error === 'string' && error ? error : NOT_SENT;
  } catch {
    return NOT_SENT;
  }
}

/** Puts files with a lease that is saved, one after another. Those that are there already stay. */
export async function sendFiles(
  leaseId: string,
  files: readonly LeaseFile[],
): Promise<{ files: LeaseFile[]; lost: number }> {
  const after: LeaseFile[] = [];
  for (const one of files) {
    if (one.sent) {
      after.push(one);
      continue;
    }
    const problem = await send(leaseId, one.file);
    after.push({ ...one, sent: !problem, problem });
  }
  return { files: after, lost: after.filter(({ sent }) => !sent).length };
}

/** What a toast says of files that did not go up. */
export const lostText = (lost: number) =>
  lost === 1 ? 'The file could not be uploaded.' : `${lost} files could not be uploaded.`;
