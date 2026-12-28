import { describe, expect, it } from 'vitest';
import { textTo } from '@/lib/phone';

describe('the number a text goes to', () => {
  it.each([
    ['(512) 555-0147', '+15125550147'],
    ['512.555.0147', '+15125550147'],
    ['5125550147', '+15125550147'],
    ['1 512 555 0147', '+15125550147'],
    ['+1 (512) 555-0147', '+15125550147'],
    [' +44 20 7946 0958 ', '+442079460958'],
    ['+36301234567', '+36301234567'],
  ])('of %s is %s', (typed, number) => expect(textTo(typed)).toBe(number));

  it.each([
    ['', 'nothing'],
    ['555-0147', 'no area code'],
    ['(012) 555-0147', 'no such area'],
    ['(112) 555-0147', 'no such area'],
    ['2 512 555 0147', 'a digit too many'],
    ['512 555 0147 x12', 'an extension'],
    ['+0 512 555 0147', 'no such country'],
    ['+1 512', 'a part of one'],
    ['+1234567890123456', 'more than any number has'],
  ])('is none for “%s”: %s', (typed) => expect(textTo(typed)).toBeNull());
});
