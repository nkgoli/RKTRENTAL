import {
  contactLines,
  contactParts,
  fitted,
  isKnown,
  needsName,
  type Company,
} from '@/lib/company/core';

type Fact = { label: string; value: string };

/** A part of an email under a heading of its own. */
export type MailPart = { heading: string; text?: string[]; facts?: Fact[]; list?: string[] };

/** One email: what it is about and the one thing to do. Written once, sent as text and as HTML. */
export type MailContent = {
  subject: string;
  heading: string;
  /** Who reads it. Left out where only somebody else says so. */
  name?: string;
  /** One paragraph each. */
  text: string[];
  /** Digits to type into the app, which only the reader may know. */
  code?: string;
  /** For a letter that has more to say. */
  parts?: MailPart[];
  facts?: Fact[];
  /** Left out for somebody who has no login to use it with. */
  action?: {
    label: string;
    url: string;
    /** Whoever opens it gets into the account, so it must not be kept where others can read it. */
    private?: boolean;
  };
  /** What to know about the link. */
  note?: string;
  /** What the heading's color says. Without one it is black on white. */
  mark?: keyof typeof MARKS;
  /** Who it comes from, as the reader knows them. */
  from: string;
  /** What they say about themselves: `signedBy` adds it. */
  company?: Company;
  /** Under all of it: how to stop emails that nobody pressed a button for. */
  footer?: string;
};

/** The app's own colors (styles/globals.css); mail programs read no style sheets. */
const MARKS = {
  paid: ['#d9f0e2', '#10402a'],
  way: ['#d8e6fc', '#143466'],
  late: ['#cf3319', '#ffffff'],
  soon: ['#ffefc4', '#523b00'],
  ends: ['#ffc83a', '#3a2900'],
  fix: ['#e5defa', '#38246f'],
};
const INK = '#16181d';
const MUTED = '#5b5f69';
const LINE = '1px solid #e5e6ea';
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

/** Names come from forms and imports; in an email each stays on its own line. */
const line = (value: string) => value.replace(/\s+/g, ' ').trim();
const escaped = (value: string) =>
  line(value).replace(
    /[&<>"']/g,
    (sign) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[sign]!,
  );

export const hello = ({ name }: Pick<MailContent, 'name'>) =>
  name ? `Hello ${line(name)},` : 'Hello,';

export const mailSubject = (content: MailContent) => line(content.subject);

/**
 * What a company says about itself, on an email that comes from it. The app's own stay the app's, and so
 * do those of a company that says nothing. `site` is where the app is: without it, only the app itself
 * can show the logo.
 */
export function signedBy(
  content: MailContent,
  company: Company,
  site = content.action?.url,
): MailContent {
  if (content.from !== company.name || !isKnown(company)) return content;
  const { logo } = company;
  const whole = (href: string) => (/^https?:/.test(site ?? '') ? new URL(href, site).href : href);
  return {
    ...content,
    company: { ...company, logo: logo && { ...logo, href: whole(logo.href) } },
  };
}

/** `keepLink: false` leaves a private link or code out, for the copy that is stored. */
export function mailText(content: MailContent, { keepLink = true } = {}): string {
  const { action, code, parts = [], facts = [], note, company, footer } = content;
  const row = ({ label, value }: Fact) => `${line(label)}: ${line(value)}`;
  return [
    hello(content),
    ...content.text.map(line),
    code && (keepLink ? line(code) : '(private code)'),
    ...parts.map(({ heading, text = [], facts: own = [], list = [] }) =>
      [
        line(heading),
        ...text.map(line),
        ...own.map(row),
        ...list.map((value) => `- ${line(value)}`),
      ].join('\n'),
    ),
    facts.map(row).join('\n'),
    action &&
      `${line(action.label)}:\n${action.private && !keepLink ? '(private link)' : action.url}`,
    note && line(note),
    [content.from, ...(company ? contactLines(company) : [])].map(line).join('\n'),
    footer && line(footer),
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** The company's logo or name. Where pictures aren't shown, it is the name in any case. */
function letterhead({ name, logo }: Company): string {
  if (!logo) return escaped(name);
  const { width, height } = fitted(logo, { width: 200, height: 40 });
  const picture = (alt: string, style: string) =>
    `<img src="${escaped(logo.href)}" width="${width}" height="${height}" alt="${escaped(alt)}" style="${style}border:0;">`;
  return needsName(logo)
    ? `${picture('', 'display:inline-block;vertical-align:middle;margin:0 12px 0 0;')}<span style="display:inline-block;vertical-align:middle;">${escaped(name)}</span>`
    : picture(name, 'display:block;');
}

export function mailHtml(content: MailContent): string {
  const { action, code, parts = [], facts = [], mark, note, company, footer } = content;
  const [paper, ink] = mark ? MARKS[mark] : ['#ffffff', INK];
  const head = company ? letterhead(company) : 'RocketRental';
  const whole = (part: string) => `<span style="display:inline-block;">${escaped(part)}</span>`;
  const foot = [
    escaped(content.from),
    ...(company ? contactParts(company).map((parts) => parts.map(whole).join(' ')) : []),
    ...(footer ? [escaped(footer)] : []),
  ].join('<br>');
  const paragraph = (value: string, style = '') =>
    `<p style="margin:0 0 16px;font:400 16px/24px ${FONT};color:${INK};${style}">${value}</p>`;
  const table = (rows: Fact[]) => {
    const cells = rows
      .map(
        ({ label, value }) =>
          `<tr><td valign="top" style="padding:12px 16px 12px 0;border-bottom:${LINE};font:400 15px/20px ${FONT};color:${MUTED};">${escaped(label)}</td>` +
          `<td valign="top" align="right" style="padding:12px 0;border-bottom:${LINE};font:600 15px/20px ${FONT};color:${INK};text-align:right;">${escaped(value)}</td></tr>`,
      )
      .join('');
    return (
      cells &&
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px;border-top:${LINE};">${cells}</table>`
    );
  };
  const part = ({ heading, text = [], facts: own = [], list = [] }: MailPart) => {
    const items = list
      .map((value) => `<li style="margin:0 0 4px;">${escaped(value)}</li>`)
      .join('');
    return [
      `<h2 style="margin:28px 0 8px;font:700 17px/24px ${FONT};color:${INK};">${escaped(heading)}</h2>`,
      ...text.map((value) => paragraph(escaped(value))),
      table(own),
      items &&
        `<ul style="margin:0 0 16px;padding:0 0 0 20px;font:400 16px/24px ${FONT};color:${INK};">${items}</ul>`,
    ].join('');
  };
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escaped(content.subject)}</title>
</head>
<body style="margin:0;padding:0;background:#f3f4f6;">
<div style="display:none;max-height:0;overflow:hidden;">${escaped(content.text[0] ?? note ?? '')}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f3f4f6;">
<tr><td align="center" style="padding:28px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:540px;text-align:left;">
<tr><td style="padding:20px 24px;background:#ffffff;border-radius:14px 14px 0 0;font:700 17px/24px ${FONT};letter-spacing:-0.01em;color:${INK};">${head}</td></tr>
<tr><td style="padding:${mark ? '24px' : '4px 24px 0'};background:${paper};">
<h1 style="margin:0;font:700 28px/34px ${FONT};letter-spacing:-0.02em;color:${ink};">${escaped(content.heading)}</h1>
</td></tr>
<tr><td style="padding:${mark ? 24 : 16}px 24px 28px;background:#ffffff;border-radius:0 0 14px 14px;">
${paragraph(escaped(hello(content)))}
${content.text.map((value) => paragraph(escaped(value))).join('\n')}
${
  code
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px;"><tr><td align="center" style="padding:16px 10px 16px 18px;background:#f3f4f6;border-radius:10px;font:700 32px/40px ${FONT};letter-spacing:8px;color:${INK};">${escaped(code)}</td></tr></table>`
    : ''
}
${[...parts.map(part), table(facts)].filter(Boolean).join('\n')}
${
  action
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 0;"><tr><td align="center" style="background:${INK};border-radius:10px;">
<a href="${escaped(action.url)}" target="_blank" rel="noopener" style="display:block;padding:14px 20px;font:600 16px/20px ${FONT};color:#ffffff;text-decoration:none;">${escaped(action.label)}</a>
</td></tr></table>`
    : ''
}
${note ? paragraph(escaped(note), `margin:20px 0 0;font-size:14px;color:${MUTED};`) : ''}
</td></tr>
<tr><td style="padding:18px 24px 0;font:400 13px/20px ${FONT};color:${MUTED};">${foot}</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}
