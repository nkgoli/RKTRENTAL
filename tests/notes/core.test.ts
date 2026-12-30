import { expect, it } from 'vitest';
import { aboutOf, MAX_NOTE_LENGTH, parseNote } from '@/lib/notes/core';

const typed = (body: string) => new Map([['body', body]]);

it('is about one thing, whatever else is sent along', () => {
  for (const about of [{ tenantId: 'a' }, { leaseId: 'a' }, { unitId: 'a' }, { propertyId: 'a' }])
    expect(aboutOf(about)).toEqual(about);
  // Nobody writes about a tenant as one who writes about a home.
  expect(aboutOf({ unitId: 'home', tenantId: 'alex' })).toEqual({ tenantId: 'alex' });
  expect(aboutOf({ propertyId: 'maple', leaseId: 'lease' })).toEqual({ leaseId: 'lease' });
  // An answer can hold anything. None of it finds what it didn't name.
  expect(aboutOf({ unitId: { not: '' }, organizationId: 'theirs' })).toEqual({
    unitId: '[object Object]',
  });
  expect(aboutOf({ organizationId: 'theirs' })).toEqual({ tenantId: 'undefined' });
});

it('says something, and not too much', () => {
  expect(parseNote(typed(' Two\ncats \n'))).toEqual({ text: 'Two\ncats' });
  const blank = { problems: { body: 'Write a note before saving.' } };
  for (const empty of [typed(' \n '), new Map<string, string>()])
    expect(parseNote(empty)).toEqual(blank);
  const long = 'x'.repeat(MAX_NOTE_LENGTH);
  expect(parseNote(typed(` ${long} `))).toEqual({ text: long });
  expect(parseNote(typed(`${long}x`))).toEqual({
    problems: { body: 'Notes can be up to 2000 characters.' },
  });
});
