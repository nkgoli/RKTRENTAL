import { describe, expect, it } from 'vitest';
import {
  beginning,
  besidePlate,
  everyonePath,
  filesProblem,
  idsOf,
  inboxPath,
  membersFrom,
  membersOf,
  piecesOf,
} from '@/lib/messages/core';
import { filesText, wordsOf } from '@/lib/messages/news';

describe('the people of a conversation', () => {
  it('are the same however they are listed', () => {
    expect(membersOf(['kim', 'dana', ' kim ', ''])).toBe('dana,kim');
    expect(membersFrom('kim,,dana, kim')).toBe('dana,kim');
    expect(membersFrom('')).toBe('');
    expect(idsOf('dana,kim')).toEqual(['dana', 'kim']);
    expect(inboxPath('LANDLORD', 'dana,kim')).toBe('/inbox?with=dana,kim');
    expect(inboxPath('TENANT', 'dana')).toBe('/messages?with=dana');
    expect(everyonePath('maple')).toBe('/inbox?everyone=maple');
  });
});

describe('a home beside its number', () => {
  it('is only the building', () => {
    expect(besidePlate('Maple Court 2A', '2A')).toBe('Maple Court');
    expect(besidePlate('18 Elm Street', '')).toBe('18 Elm Street');
    // The number is part of the name of the building as well.
    expect(besidePlate('Tower 12 Unit 12', '12')).toBe('Tower 12 Unit');
    expect(besidePlate('Maple Court 2A and Harbor Lofts 5', '')).toBe(
      'Maple Court 2A and Harbor Lofts 5',
    );
    expect(besidePlate('', '')).toBe('');
  });
});

describe('the beginning of a message', () => {
  it('fits on a line', () => {
    expect(beginning(' The heating\n\nis  off. ', 0, 0)).toBe('The heating is off.');
    const long = beginning('word '.repeat(50), 0, 0);
    expect(long).toHaveLength(160);
    expect(long.endsWith('word…')).toBe(true);
    expect(beginning('a'.repeat(160), 0, 0)).toBe('a'.repeat(160));
  });
  it('says what came without words', () => {
    expect(beginning('', 1, 1)).toBe('Photo');
    expect(beginning('', 3, 3)).toBe('3 photos');
    expect(beginning(' ', 1, 0)).toBe('File');
    expect(beginning('', 3, 2)).toBe('3 files');
    expect(beginning('Look', 3, 2)).toBe('Look');
  });
});

describe('the files of a message', () => {
  const MB = 1024 * 1024;
  const file = (name: string, size = 1) => ({ name, size });
  it('can be photos, PDFs and Word files', () => {
    expect(filesProblem([])).toBeNull();
    expect(
      filesProblem(['a.JPG', 'b.jpeg', 'c.png', 'd.pdf', 'e.docx'].map((name) => file(name))),
    ).toBeNull();
    expect(filesProblem([file('a.doc'), file('IMG_1.HEIC')])).toBeNull();
    for (const name of ['a.exe', 'pdf', 'a.pdf.zip', 'a.html'])
      expect(filesProblem([file('ok.pdf'), file(name)])).toBe(
        `“${name}” can’t be sent. Choose a photo, a PDF or a Word file.`,
      );
  });
  it('have their limits', () => {
    const many = (count: number, size: number) => Array(count).fill(file('a.pdf', size));
    expect(filesProblem(many(5, 10 * MB))).toBeNull();
    expect(filesProblem(many(6, 1))).toBe('A message can have up to 5 files.');
    expect(filesProblem(many(2, 25 * MB))).toBeNull();
    expect(filesProblem(many(1, 25 * MB + 1))).toBe('A file can have up to 25 MB.');
    expect(filesProblem([...many(2, 25 * MB), file('b.pdf')])).toBe(
      'Together, the files can have up to 50 MB.',
    );
  });
  it('are named in an email', () => {
    const photo = { name: 'a.jpg', kind: 'PHOTO' };
    const paper = { name: 'Lease.pdf', kind: 'OTHER' };
    expect(filesText([])).toBe('');
    expect(filesText([photo])).toBe('1 photo');
    expect(filesText([photo, paper, photo])).toBe('2 photos, Lease.pdf');
  });
});

describe('web addresses in a message', () => {
  const links = (text: string) => piecesOf(text).flatMap(({ href }) => href ?? []);
  it('stand apart, and the text stays as it is', () => {
    const text = 'See https://example.com/a?b=1&c=2, or http://b.example.\nThank you!';
    expect(piecesOf(text)).toEqual([
      { text: 'See ' },
      { text: 'https://example.com/a?b=1&c=2', href: 'https://example.com/a?b=1&c=2' },
      { text: ', or ' },
      { text: 'http://b.example', href: 'http://b.example' },
      { text: '.\nThank you!' },
    ]);
    expect(piecesOf('No link')).toEqual([{ text: 'No link' }]);
    expect(piecesOf('')).toEqual([]);
  });
  it('end before what belongs to the sentence', () => {
    expect(links('(https://example.com/a)')).toEqual(['https://example.com/a']);
    expect(links('https://example.com/a_(b)')).toEqual(['https://example.com/a_(b)']);
    expect(links('(see https://example.com/a_(b)).')).toEqual(['https://example.com/a_(b)']);
    expect(links('“https://example.com”? ‘https://b.example/a’…')).toEqual([
      'https://example.com',
      'https://b.example/a',
    ]);
    expect(links('https://example.com/!')).toEqual(['https://example.com/']);
  });
  it('are nothing else', () => {
    expect(links('javascript:alert(1) data:text/html,hi file:///etc ftp://a')).toEqual([]);
    expect(links('https:// http://')).toEqual([]);
    expect(links('<a href="https://example.com/x">')).toEqual(['https://example.com/x']);
  });
});

describe('several messages in one email', () => {
  const say = (by: string, text: string, over = {}) => ({
    by,
    text,
    everyoneAt: null as string | null,
    files: [] as { name: string; kind: string }[],
    ...over,
  });
  it('name whoever writes where there are several', () => {
    expect(wordsOf([say('Dana', 'One\n\nTwo'), say('Dana', 'Three')])).toEqual({
      by: 'Dana',
      everyoneAt: null,
      text: ['One', 'Two', 'Three'],
      files: '',
    });
    const photo = { name: 'a.jpg', kind: 'PHOTO' };
    expect(
      wordsOf([
        say('Dana', 'One'),
        say('Kim', '', { files: [photo] }),
        say('Kim', 'Two'),
        say('Dana', 'Three', { files: [photo] }),
      ]),
    ).toEqual({
      by: 'Dana and Kim',
      everyoneAt: null,
      text: ['Dana:', 'One', 'Two', 'Dana:', 'Three'],
      files: '2 photos',
    });
  });
  it('went to everyone only when all of them did', () => {
    const all = { everyoneAt: 'Maple Court' };
    expect(wordsOf([say('Jo', 'One', all), say('Jo', 'Two', all)]).everyoneAt).toBe('Maple Court');
    expect(wordsOf([say('Jo', 'One', all), say('Jo', 'Two')]).everyoneAt).toBeNull();
    expect(wordsOf([say('Jo', 'One'), say('Jo', 'Two', all)]).everyoneAt).toBeNull();
  });
});
