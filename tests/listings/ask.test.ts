import { describe, expect, it } from 'vitest';
import { askingOf, askingProblems, isMachine, TRAP } from '@/lib/listings/ask';

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};
const grace = { name: 'Grace Turner', email: 'grace@example.com', phone: '', text: 'Is it free?' };

describe('what somebody fills in who found a home', () => {
  it('is tidied up', () => {
    const typed = {
      name: ' Grace \n Turner ',
      email: ' Grace@Example.com ',
      text: ' Hi\r\nthere ',
    };
    expect(askingOf(form(typed))).toEqual({
      name: 'Grace Turner',
      email: 'grace@example.com',
      phone: '',
      text: 'Hi\nthere',
    });
    const file = new FormData();
    file.set('name', new File(['x'], 'x.txt'));
    expect(askingOf(file).name).toBe('');
  });

  it('can be sent when nothing is wrong', () => {
    expect(askingProblems(grace, 'question')).toBeNull();
    expect(askingProblems({ ...grace, phone: '(512) 555-0100' }, 'question')).toBeNull();
    // To apply takes a name and an address to send the link to.
    expect(askingProblems({ ...grace, text: '' }, 'application')).toBeNull();
  });

  it('says what is wrong, by field', () => {
    const empty = { name: '', email: '', phone: '', text: '' };
    expect(askingProblems(empty, 'question')).toEqual({
      name: 'Enter your name.',
      email: expect.stringMatching(/email/),
      text: 'Write your question.',
    });
    expect(Object.keys(askingProblems(empty, 'application')!)).toEqual(['name', 'email']);
    const wrong = { name: 'x'.repeat(121), email: 'grace', phone: '1', text: 'x'.repeat(1001) };
    expect(askingProblems(wrong, 'question')).toEqual({
      name: 'Use 120 characters or fewer.',
      email: expect.stringMatching(/email/),
      phone: 'Enter a valid phone number.',
      text: 'Use 1000 characters or fewer.',
    });
    expect(
      askingProblems({ ...grace, name: 'x'.repeat(120), text: 'x'.repeat(1000) }, 'question'),
    ).toBeNull();
  });

  it('is no person’s when the field nobody sees is filled in', () => {
    expect(isMachine(form({ ...grace }))).toBe(false);
    expect(isMachine(form({ ...grace, [TRAP]: '' }))).toBe(false);
    expect(isMachine(form({ ...grace, [TRAP]: 'Buy now' }))).toBe(true);
  });
});
