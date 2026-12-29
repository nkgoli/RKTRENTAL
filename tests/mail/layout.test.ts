import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mailHtml, mailSubject, mailText, type MailContent } from '@/lib/mail/layout';

const content = {
  subject: 'Your lease for Maple Court · Unit 2A is ready to sign',
  heading: 'Your lease is ready to sign',
  name: 'Alex Wu',
  text: ['Jordan Mills sent you your lease.'],
  facts: [
    { label: 'Home', value: 'Maple Court · Unit 2A' },
    { label: 'Term', value: 'Jan 1, 2027 – Nov 30, 2027' },
  ],
  action: {
    label: 'Review and sign',
    url: 'https://rentals.example/welcome/secret',
    private: true,
  },
  note: 'This link is only for you.',
  from: 'Harbor Homes',
} satisfies MailContent;

describe('an email', () => {
  it('says the same as text and as HTML', () => {
    expect(mailText(content)).toBe(
      [
        'Hello Alex Wu,',
        'Jordan Mills sent you your lease.',
        'Home: Maple Court · Unit 2A\nTerm: Jan 1, 2027 – Nov 30, 2027',
        'Review and sign:\nhttps://rentals.example/welcome/secret',
        'This link is only for you.',
        'Harbor Homes',
      ].join('\n\n'),
    );
    const html = mailHtml(content);
    for (const part of [
      content.heading,
      'Hello Alex Wu,',
      ...content.text,
      ...content.facts.flatMap(({ label, value }) => [label, value]),
      content.note,
      'Harbor Homes',
      'href="https://rentals.example/welcome/secret"',
    ])
      expect(html).toContain(part);
  });

  it('leaves out what there is nothing to say about', () => {
    const short = { ...content, facts: undefined, note: undefined };
    expect(mailText(short)).not.toMatch(/Home:|\n\n\n/);
    expect(mailHtml(short)).not.toMatch(/undefined|Home<|only for you/);
  });

  it('says more under headings of their own, in the order they stand in', () => {
    const letter = {
      ...content,
      parts: [
        { heading: 'Why', list: ['Income below 3 times the rent', 'References'] },
        {
          heading: 'The report',
          text: ['A company made it.', 'You can get a copy.'],
          facts: [{ label: 'Company', value: 'Clearview' }],
        },
      ],
      action: undefined,
    };
    expect(mailText(letter).split('\n\n').slice(1, 5)).toEqual([
      'Jordan Mills sent you your lease.',
      'Why\n- Income below 3 times the rent\n- References',
      'The report\nA company made it.\nYou can get a copy.\nCompany: Clearview',
      'Home: Maple Court · Unit 2A\nTerm: Jan 1, 2027 – Nov 30, 2027',
    ]);
    const html = mailHtml(letter);
    const said = [...html.matchAll(/<(h2|p|li|td)\b[^>]*>([^<\n]+)</g)].map(
      ([, tag, words]) => `${tag} ${words}`,
    );
    expect(said.slice(1, 10)).toEqual([
      'p Hello Alex Wu,',
      'p Jordan Mills sent you your lease.',
      'h2 Why',
      'li Income below 3 times the rent',
      'li References',
      'h2 The report',
      'p A company made it.',
      'p You can get a copy.',
      'td Company',
    ]);
    // A list and a table are only there for what has one.
    expect(html.match(/<ul /g)).toHaveLength(1);
    expect(html.match(/border-top:1px/g)).toHaveLength(2);
  });

  it('greets nobody by a name that only somebody else gave', () => {
    const unnamed = { ...content, name: undefined };
    expect(mailText(unnamed)).toMatch(/^Hello,\n\nJordan Mills sent/);
    expect(mailHtml(unnamed)).toContain('>Hello,</p>');
  });

  it('has no button for somebody who can’t use one, and ends with how to stop it', () => {
    const footer = 'To stop these emails, turn them off.';
    const plain = { ...content, action: undefined, footer };
    expect(mailText(plain)).toMatch(
      /only for you\.\n\nHarbor Homes\n\nTo stop these emails, turn them off\.$/,
    );
    expect(mailText(plain)).not.toMatch(/Review|undefined|\n\n\n/);
    expect(mailHtml(plain)).not.toMatch(/<a |undefined/);
    expect(mailHtml(plain)).toContain('Harbor Homes<br>To stop these emails, turn them off.');
  });

  it('keeps a private link out of the copy that is stored, and only that', () => {
    const stored = mailText(content, { keepLink: false });
    expect(stored).toContain('Review and sign:\n(private link)');
    expect(stored).not.toContain('secret');
    const open = { ...content, action: { ...content.action, private: false } };
    expect(mailText(open, { keepLink: false })).toContain(content.action.url);
  });

  it('shows a code large, and keeps it out of the copy that is stored', () => {
    const asked = { ...content, facts: undefined, action: undefined, code: '042042' };
    expect(mailText(asked).split('\n\n').slice(1, 4)).toEqual([
      'Jordan Mills sent you your lease.',
      '042042',
      'This link is only for you.',
    ]);
    expect(mailHtml(asked)).toMatch(/font:700 32px[^>]*>042042<\/td>/);
    const stored = mailText(asked, { keepLink: false });
    expect(stored).toContain('\n\n(private code)\n\n');
    expect(stored).not.toContain('042042');
    expect(mailText(content)).not.toContain('(private code)');
    expect(mailHtml(content)).not.toContain('font:700 32px');
  });

  it('has the colors of the app, and only for what they mean there', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../../src/styles/globals.css'), 'utf8');
    const token = (name: string) => new RegExp(`--${name}: (#[\\da-f]{6});`).exec(css)![1];
    /** The styles of the cell around the heading, and of the heading. */
    const heading = (html: string) => /<td style="([^"]*)">\n<h1 style="([^"]*)"/.exec(html)!;
    for (const mark of ['late', 'soon', 'ends', 'fix'] as const) {
      const [, band, words] = heading(mailHtml({ ...content, mark }));
      expect(band).toContain(`background:${token(mark)};`);
      expect(words).toContain(`color:${mark === 'late' ? '#ffffff' : token(`${mark}-ink`)};`);
    }
    const [, band, words] = heading(mailHtml(content));
    expect(band).toContain('background:#ffffff;');
    expect(words).toContain(`color:${token('design-text')};`);
  });

  it('shows names as they are typed and never as markup, links or more headers', () => {
    const hostile = 'Ana <img src=x onerror="alert(1)"> & Co\r\nBcc: all@example.test';
    const mail = {
      ...content,
      code: hostile,
      subject: `Your lease for ${hostile}`,
      heading: hostile,
      name: hostile,
      text: [`${hostile} sent you your lease.`],
      facts: [{ label: 'Home', value: hostile }],
      from: hostile,
      parts: [
        {
          ...{ heading: hostile, text: [hostile], list: [hostile] },
          facts: [{ label: hostile, value: hostile }],
        },
      ],
      action: { label: 'Review and sign', url: 'https://rentals.example/?a=1&b="><script>' },
    };
    const html = mailHtml(mail);
    expect(html).not.toMatch(/<img|<script|onerror="/);
    expect(html).toContain('Ana &lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; Co');
    expect(html).toContain('href="https://rentals.example/?a=1&amp;b=&quot;&gt;&lt;script&gt;"');
    expect(mailSubject(mail)).not.toMatch(/[\r\n]/);
    expect(mailText(mail)).not.toMatch(/^Bcc:/m);
  });
});
