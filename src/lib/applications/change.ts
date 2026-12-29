import { Prisma, type PrismaClient } from '@prisma/client';
import type { AuthSession } from '@/lib/auth/session';
import { db } from '@/lib/db/client';
import { lockApplications, measureChosen, UNDECIDED } from '@/lib/leasing/applicants';
import { dayIn } from '@/lib/reader-day';
import { letterOf, letterTo, setLetterAside } from '@/lib/screening/decline';
import { syncApplicationGroupStatus } from '@/lib/screening/groups';
import { canTransitionApplication, OUT, undecidedStatus } from '@/lib/screening/policy';
import { ApplicationError } from './error';
import type { ApplicationFacts } from './fields';
import { invitedHome } from './invitations';

/**
 * What the office does with an application by hand: it enters one, puts one right, and writes down that
 * somebody doesn't want the home any more. Nobody is emailed about any of it.
 */

type Actor = Pick<AuthSession, 'organizationId' | 'subjectId'>;
type Options = { client?: PrismaClient; now?: Date };
type Tx = Prisma.TransactionClient;

const GONE = 'This application is gone. Reload the page.';

const columns = ({ name, email, phone, income, movesIn, note }: ApplicationFacts) => ({
  ...{ applicantName: name, applicantEmail: email, phone, note },
  ...{ monthlyIncome: income, moveInDate: movesIn },
});

/** The home somebody applies for. It can't be one that is archived. */
async function openHome(tx: Tx, organizationId: string, id: string) {
  const unit = await tx.unit.findFirst({
    where: { id, organizationId, status: { not: 'ARCHIVED' }, property: { archivedAt: null } },
    include: { property: true, listing: { select: { showsAddress: true } } },
  });
  if (!unit) throw new ApplicationError('Choose a home.', 'home');
  return unit;
}

/** Enters an application that reached the office on paper or by phone. */
export async function addApplication(
  organizationId: string,
  facts: ApplicationFacts,
  { client = db }: Pick<Options, 'client'> = {},
): Promise<{ id: string }> {
  return client.$transaction(async (tx) => {
    const { id: unitId } = await openHome(tx, organizationId, facts.home);
    return tx.application.create({
      data: { organizationId, unitId, ...columns(facts), appliedAt: facts.applied.at },
      select: { id: true },
    });
  });
}

/** Puts right what an application says, whatever has been decided about it, or its home. */
export async function changeApplication(
  organizationId: string,
  id: string,
  facts: ApplicationFacts,
  { client = db, now = new Date(), zone }: Options & { zone?: string } = {},
): Promise<void> {
  await client.$transaction(async (tx) => {
    await lockApplications(tx, organizationId, id, facts.home);
    const one = await tx.application.findFirst({
      where: { id, organizationId },
      select: {
        ...{ unitId: true, appliedAt: true, applicantEmail: true, applicationGroupId: true },
        ...{ declineLetter: true, invitation: { select: { createdBy: true } } },
      },
    });
    if (!one) throw new ApplicationError(GONE);
    const moved = facts.home === one.unitId ? null : await openHome(tx, organizationId, facts.home);

    // As long as it hasn't been emailed, their letter goes to whom and is about what is right.
    const letter = letterOf(one.declineLetter);
    const unsent = letter && !(await letterTo(organizationId, { id, ...one }, tx)).told;
    const { on, at } = facts.applied;
    await tx.application.update({
      where: { id },
      data: {
        ...columns(facts),
        unitId: facts.home,
        // On the same day it stays the very moment.
        appliedAt: dayIn(zone, one.appliedAt) === on ? one.appliedAt : at,
        ...(unsent && {
          declineLetter: {
            ...letter,
            to: facts.name,
            ...(moved && {
              home: invitedHome({ createdBy: one.invitation?.createdBy ?? '', unit: moved }),
              state: moved.property.state,
            }),
          },
        }),
      },
    });
    if (moved && one.applicationGroupId) {
      // Those who apply together do so for the same home.
      const { applicationGroupId } = one;
      const data = { unitId: moved.id };
      await tx.application.updateMany({ where: { organizationId, applicationGroupId }, data });
      await tx.applicationGroup.update({ where: { id: applicationGroupId }, data });
    }
    for (const unitId of new Set([one.unitId, facts.home]))
      await measureChosen(tx, organizationId, unitId, now);
  });
}

/** Writes down that somebody doesn't want the home any more. */
export async function withdrawApplication(
  { organizationId, subjectId }: Actor,
  id: string,
  { client = db, now = new Date() }: Options = {},
): Promise<void> {
  await client.$transaction(async (tx) => {
    await lockApplications(tx, organizationId, id);
    const one = await tx.application.findFirst({
      where: { id, organizationId },
      select: { status: true, unitId: true },
    });
    if (!one) throw new ApplicationError(GONE);
    if (one.status === 'WITHDRAWN') return;
    if (!canTransitionApplication(one.status, 'WITHDRAWN'))
      throw new ApplicationError('This application has been decided already.');
    await tx.application.update({
      where: { id },
      data: { ...UNDECIDED, status: 'WITHDRAWN', decidedAt: now, decidedBy: subjectId },
    });
    await syncApplicationGroupStatus(tx, id);
    // Whoever was chosen with them earns less alone.
    await measureChosen(tx, organizationId, one.unitId, now);
  });
}

/** Takes back that somebody was declined or didn't want the home. They are where they were before. */
export async function reopenApplication(
  organizationId: string,
  id: string,
  { client = db }: Pick<Options, 'client'> = {},
): Promise<void> {
  await client.$transaction(async (tx) => {
    await lockApplications(tx, organizationId, id);
    const one = await tx.application.findFirst({
      where: { id, organizationId },
      select: {
        status: true,
        reports: { orderBy: { createdAt: 'desc' }, take: 1, select: { status: true } },
      },
    });
    if (!one) throw new ApplicationError(GONE);
    if (!OUT.includes(one.status)) return;
    await tx.application.update({
      where: { id },
      data: {
        ...UNDECIDED,
        status: undecidedStatus(one.reports[0]),
        declineLetter: Prisma.DbNull,
      },
    });
    await setLetterAside(tx, organizationId, id);
    await syncApplicationGroupStatus(tx, id);
  });
}
