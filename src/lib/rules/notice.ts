import type { PrismaClient } from '@prisma/client';
import { letterheadOf } from '@/lib/company/letterhead';
import { db } from '@/lib/db/client';
import { listText, longDate } from '@/lib/lease-create/format';
import { drawEnclosed, enclosed } from '@/lib/pdf/enclosed';
import { LEFT, Paper, printable, STYLES } from '@/lib/pdf/paper';
import { todayIn } from '@/lib/reader-day';
import type { StorageAdapter } from '@/lib/storage/types';
import { homeWith } from './counts';

/** A house rule on paper, to hand over or to put up. Nobody has to sign it. */
export async function ruleNotice(
  organizationId: string,
  id: string,
  {
    client = db,
    now = new Date(),
    storage,
    zone,
  }: {
    client?: PrismaClient;
    now?: Date;
    storage: Pick<StorageAdapter, 'get'>;
    /** Where whoever prints it is: it has their date. */
    zone?: string;
  },
): Promise<{ name: string; body: Uint8Array } | null> {
  const rule = await client.houseRule.findFirst({
    where: { id, organizationId },
    select: {
      title: true,
      text: true,
      startsOn: true,
      leaseId: true,
      organization: { select: { name: true } },
      property: { select: { name: true } },
      files: {
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        select: { id: true, name: true, mimeType: true, storageKey: true },
      },
    },
  });
  if (!rule) return null;
  const home = rule.leaseId && (await homeWith(client, organizationId, rule.leaseId, now));
  // Whoever it was for has left.
  if (rule.leaseId && !home) return null;
  const [files, letterhead] = await Promise.all([
    enclosed(rule.files, storage),
    letterheadOf(organizationId, { client, storage }),
  ]);
  const { title, text, from, to, where, names } = await printable({
    title: rule.title,
    text: rule.text,
    from: rule.organization.name,
    to: home ? listText(home.tenants.map(({ name }) => name)) : '',
    where: home ? home.home : (rule.property?.name ?? 'All homes'),
    names: files.map(({ name }) => name),
  });
  const paper = await Paper.open(
    { title, creator: 'RocketRental house rule', on: now },
    JSON.stringify([title, text, from, to, where, names, { ...letterhead, logo: null }]),
  );
  paper.addPage();
  const date = longDate(new Date(todayIn(zone, now)));
  if (letterhead) {
    await paper.letterhead(letterhead);
    paper.y -= 26;
    paper.across(date, STYLES.label);
  } else {
    const first = paper.y;
    paper.lines(paper.wrap(from, 300, STYLES.strong), LEFT, STYLES.strong);
    paper.across(date, STYLES.body, first);
    paper.y -= 34;
  }
  paper.lines(['House rule'], LEFT, STYLES.label);
  paper.heading(title, 120, STYLES.title, 0);
  paper.y -= 4;
  paper.rule(paper.y);
  paper.y -= 14;
  paper.facts([
    { label: 'Applies to', value: where },
    { label: 'From', value: longDate(rule.startsOn) },
    { label: 'Tenants', value: to },
  ]);
  paper.rule(paper.y);
  paper.y -= 14;
  for (const paragraph of text.split(/\n+/).filter(Boolean)) {
    paper.text(paragraph, STYLES.notice);
    paper.y -= 8;
  }
  const attach = await drawEnclosed(
    paper,
    names.length > 1 ? 'Files' : 'File',
    files.map((file, index) => ({ ...file, name: names[index] })),
  );
  paper.foot(`${where}  ·  ${title}`);
  attach();
  return {
    name: `House rule ${rule.title}.pdf`,
    body: await paper.pdf.save(),
  };
}
