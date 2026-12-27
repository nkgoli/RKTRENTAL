'use server';

import { requireArea } from '@/lib/auth/access';
import { addPastLease } from '@/lib/leases/bring-in';
import {
  parsePastLease,
  readPastDay,
  type SignedLeaseProblems,
} from '@/lib/leases/bring-in-fields';
import {
  loadPapers,
  notSigned,
  signedOnPaper,
  takeBack,
  type HomePapers,
} from '@/lib/leases/paper';
import { leaseProblems } from '@/lib/leases/service';

type Refused = { problems: SignedLeaseProblems; message?: string };
type Saved = { saved: true } | Refused;

/** The leases of a home that a file can belong to. */
export async function loadPapersAction(unitId: string): Promise<HomePapers> {
  const { organizationId } = await requireArea('LEASING');
  return loadPapers(organizationId, String(unitId));
}

/** Adds a lease that is over, with who lived there under it. */
export async function addPastLeaseAction(
  unitId: string,
  data: FormData,
): Promise<{ saved: true; leaseId: string } | Refused> {
  const session = await requireArea('LEASING');
  const parsed = parsePastLease(data, new Date());
  if (!parsed.ok) return { problems: parsed.problems };
  try {
    const { leaseId } = await addPastLease(
      session.organizationId,
      String(unitId),
      parsed.data,
      session.name,
    );
    return { saved: true, leaseId };
  } catch (error) {
    return leaseProblems(error);
  }
}

/** A lease was signed by hand. One that is still a draft starts with it. */
export async function signedOnPaperAction(leaseId: string, data: FormData): Promise<Saved> {
  const session = await requireArea('LEASING');
  const { day, problem } = readPastDay(String(data.get('signedOn') ?? '').trim(), new Date());
  if (problem) return { problems: { signedOn: problem } };
  return change(() => signedOnPaper(session.organizationId, String(leaseId), day, session.name));
}

/** It was not signed by hand after all. */
export async function notSignedAction(leaseId: string): Promise<Saved> {
  const session = await requireArea('LEASING');
  return change(() => notSigned(session.organizationId, String(leaseId), session.name));
}

/** Takes back a lease that is out for signature. */
export async function takeBackAction(leaseId: string): Promise<Saved> {
  const session = await requireArea('LEASING');
  return change(() => takeBack(session.organizationId, String(leaseId), session.name));
}

async function change(run: () => Promise<void>): Promise<Saved> {
  try {
    await run();
    return { saved: true };
  } catch (error) {
    return leaseProblems(error);
  }
}
