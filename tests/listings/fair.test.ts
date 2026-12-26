import { describe, expect, it } from 'vitest';
import { adWarnings } from '@/lib/listings/fair';

const LAW = 'can break fair housing law.';

describe('words an ad should rather not say', () => {
  it.each([
    ['Sorry, no kids.', 'No kids'],
    ['No   children please', 'No children'],
    ['Children not allowed', 'Children not allowed'],
    ['Adults only building', 'Adults only'],
    ['ideal for a mature couple', 'Mature couple'],
    ['Perfect for empty nesters', 'Empty nesters'],
    ['a child-free home', 'Child-free'],
    ['No wheelchairs', 'No wheelchairs'],
    ['no emotional support animals', 'No emotional support animals'],
    ['No service dogs', 'No service dogs'],
    ['Females only', 'Females only'],
    ['only women', 'Only women'],
    ['Christian home, christians preferred', 'Christians preferred'],
    ['whites only', 'Whites only'],
    ['No Mexicans', 'No Mexicans'],
    ['in an asian neighborhood', 'Asian neighborhood'],
    ['English speaking only', 'English speaking only'],
    ['must speak English', 'Must speak English'],
    ['U.S. citizens only', 'U.S. citizens only'],
  ])('points at “%s”', (text, phrase) => {
    expect(adWarnings(text)).toEqual([`“${phrase}” ${LAW}`]);
  });

  it.each([
    'No Section 8',
    'We don’t accept Section 8',
    'We do not take vouchers',
    'no housing vouchers',
    'Section 8 not accepted',
  ])('knows that many states protect where the rent comes from: “%s”', (text) => {
    expect(adWarnings(text)).toEqual([
      expect.stringMatching(/^“[^”]+” isn’t allowed in many states\.$/),
    ]);
  });

  it.each([
    'No smoking. No pets. Kids’ playground next door.',
    'Close to schools, a church and the women’s clinic.',
    'White cabinets, only black appliances, no black mold.',
    'Mature trees, a singles tennis court and a couple of parks.',
    'Section 8 and vouchers are welcome.',
    'European-style kitchen, no European outlets.',
    'Families, couples and singles are all welcome.',
    'Wheelchair access. Service animals are welcome.',
    'Adult swim lessons at the pool nearby.',
    'No menus, no blackouts, no manual labor.',
    '',
  ])('leaves alone what is fine: “%s”', (text) => {
    expect(adWarnings(text)).toEqual([]);
  });

  it('says each of them once', () => {
    expect(adWarnings('No kids. NO KIDS! Adults only, no Section 8.')).toEqual([
      `“NO KIDS” ${LAW}`,
      `“Adults only” ${LAW}`,
      '“No Section 8” isn’t allowed in many states.',
    ]);
  });
});
