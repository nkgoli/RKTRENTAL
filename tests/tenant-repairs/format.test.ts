import { describe, expect, it } from 'vitest';
import {
  composeDescription,
  parseDescription,
  saysMore,
  titleFrom,
} from '../../src/app/(tenant)/repairs/format';

describe('tenant repair description', () => {
  it('gives back what, where, entry and text', () => {
    const description = composeDescription(
      { category: 'Water', where: 'Kitchen', entry: 'home' },
      'Faucet leaks.\nStarted Monday.',
    );
    expect(description).toBe(
      'Category: Water\nWhere: Kitchen\nEntry permission: I need to be home — call first\n\nFaucet leaks.\nStarted Monday.',
    );
    expect(parseDescription(description)).toEqual({
      category: 'Water',
      where: 'Kitchen',
      entry: 'I need to be home — call first',
      text: 'Faucet leaks.\nStarted Monday.',
    });
  });

  it('leaves out a room that nobody chose', () => {
    const description = composeDescription({ category: 'Heat', entry: 'key' }, 'Cold radiator');
    expect(description).not.toContain('Where:');
    expect(parseDescription(description)).toMatchObject({
      category: 'Heat',
      where: null,
      text: 'Cold radiator',
    });
  });

  it('takes a manager’s own words as they are', () => {
    const plain = { category: null, where: null, entry: null, text: 'Loose latch' };
    expect(parseDescription('Loose latch')).toEqual(plain);
    expect(parseDescription('Category: \n\nLoose latch')).toEqual(plain);
    expect(parseDescription(null).text).toBe('');
  });

  it('reads the repairs from before, also with Windows line endings', () => {
    expect(parseDescription('Category: Plumbing\r\n\r\nLeaking tap')).toEqual({
      category: 'Plumbing',
      where: null,
      entry: null,
      text: 'Leaking tap',
    });
    expect(
      parseDescription(
        'Category: Electrical\r\nEntry permission: Vendor may enter with manager key\r\n\r\nLight flickers',
      ),
    ).toEqual({
      category: 'Electrical',
      where: null,
      entry: 'Vendor may enter with manager key',
      text: 'Light flickers',
    });
  });

  it('derives a short title from the first sentence, without its period', () => {
    expect(titleFrom('Kitchen faucet leaks under the sink. Water pools.')).toBe(
      'Kitchen faucet leaks under the sink',
    );
    expect(titleFrom(' Is this normal? It hums.\nAll day.')).toBe('Is this normal?');
    expect(titleFrom('x'.repeat(200))).toHaveLength(78);
  });

  it('shows the text only where it says more than the title', () => {
    expect(saysMore('The tap drips.', titleFrom('The tap drips.'))).toBe(false);
    // Titles from before still have it.
    expect(saysMore('The tap drips.', 'The tap drips.')).toBe(false);
    expect(saysMore('The tap drips. All night.', 'The tap drips')).toBe(true);
    expect(saysMore('The tap drips.', 'Kitchen tap')).toBe(true);
    expect(saysMore('  ', 'Kitchen tap')).toBe(false);
  });
});
