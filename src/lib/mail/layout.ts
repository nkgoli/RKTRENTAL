/** One email: what it is about and the one thing to do. Written once, sent as text and as HTML. */
export type MailContent = {
  subject: string;
  heading: string;
  /** Who reads it. */
  name: string;
  /** One paragraph each. */
  text: string[];
  facts?: { label: string; value: string }[];
  /** Left out for somebody who has no login to use it with. */
  action?: {
    label: string;
    url: string;
    /** Whoever opens it gets into the account, so it must not be kept where others can read it. */
    private?: boolean;
  };
  /** What to know about the link. */
  note?: string;
  /** The stripe under the heading. */
  hue?: keyof typeof STRIPES;
  /** Who it comes from, as the reader knows them. */
  from: string;
  /** Under all of it: how to stop emails that nobody pressed a button for. */
  footer?: string;
};

/** The app's own colors (styles/globals.css); mail programs read no style sheets. */
const STRIPES = {
  blue: '#5b8cff',
  coral: '#ff8a6b',
  grape: '#a384f5',
  mint: '#3fcf9f',
  sun: '#ffb327',
};
const FONT = "Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

/** Names come from forms and imports; in an email each stays on its own line. */
const line = (value: string) => value.replace(/\s+/g, ' ').trim();
const escaped = (value: string) =>
  line(value).replace(
    /[&<>"']/g,
    (sign) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[sign]!,
  );

export const mailSubject = (content: MailContent) => line(content.subject);

/** `keepLink: false` leaves a private link out, for the copy that is stored. */
export function mailText(content: MailContent, { keepLink = true } = {}): string {
  const { action, facts = [], note, footer } = content;
  return [
    `Hello ${line(content.name)},`,
    ...content.text.map(line),
    facts.map(({ label, value }) => `${line(label)}: ${line(value)}`).join('\n'),
    action &&
      `${line(action.label)}:\n${action.private && !keepLink ? '(private link)' : action.url}`,
    note && line(note),
    line(content.from),
    footer && line(footer),
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function mailHtml(content: MailContent): string {
  const { action, facts = [], note, footer } = content;
  const paragraph = (value: string, style = '') =>
    `<p style="margin:0 0 16px;font:400 16px/1.55 ${FONT};color:#17233a;${style}">${value}</p>`;
  const rows = facts
    .map(
      ({ label, value }, index) =>
        `<tr><td valign="top" style="padding:${index ? 0 : 14}px 0 14px 16px;width:76px;font:400 14px/1.45 ${FONT};color:#51627a;">${escaped(label)}</td>` +
        `<td valign="top" style="padding:${index ? 0 : 14}px 16px 14px 12px;font:600 14px/1.45 ${FONT};color:#17233a;">${escaped(value)}</td></tr>`,
    )
    .join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escaped(content.subject)}</title>
</head>
<body style="margin:0;padding:0;background:#f4f7fd;">
<div style="display:none;max-height:0;overflow:hidden;">${escaped(content.text[0] ?? note ?? '')}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f4f7fd;">
<tr><td align="center" style="padding:28px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:540px;text-align:left;">
<tr><td style="padding:24px 28px 26px;background:#133481;border-radius:18px 18px 0 0;">
<p style="margin:0 0 22px;font:600 15px/1 ${FONT};color:#b4f1ff;">RocketRental</p>
<h1 style="margin:0;font:600 26px/1.2 Outfit,${FONT};letter-spacing:-0.02em;color:#ffffff;">${escaped(content.heading)}</h1>
</td></tr>
<tr><td height="6" style="height:6px;font-size:0;line-height:0;background:${STRIPES[content.hue ?? 'blue']};">&nbsp;</td></tr>
<tr><td style="padding:28px;background:#ffffff;border-radius:0 0 18px 18px;">
${paragraph(`Hello ${escaped(content.name)},`)}
${content.text.map((value) => paragraph(escaped(value))).join('\n')}
${rows && `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 24px;background:#f4f7fd;border-radius:12px;">${rows}</table>`}
${
  action
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 0;"><tr><td style="background:#245bea;border-radius:12px;">
<a href="${escaped(action.url)}" target="_blank" rel="noopener" style="display:inline-block;padding:15px 24px;font:600 16px/1.2 ${FONT};color:#ffffff;text-decoration:none;">${escaped(action.label)}</a>
</td></tr></table>`
    : ''
}
${note ? paragraph(escaped(note), 'margin:20px 0 0;font-size:14px;color:#51627a;') : ''}
</td></tr>
<tr><td style="padding:18px 28px 0;font:400 13px/1.5 ${FONT};color:#51627a;">${[content.from, footer ?? ''].filter(Boolean).map(escaped).join('<br>')}</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}
