import { describe, expect, it } from 'vitest';
import { parseOwnerInput } from '@/lib/owners/validation';

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
};

describe('an owner’s details', () => {
  it('are tidied before they are kept', () => {
    expect(
      parseOwnerInput(form({ name: '  Olive Tran ', email: ' Olive@Example.TEST ', phone: '' })),
    ).toEqual({ ok: true, data: { name: 'Olive Tran', email: 'olive@example.test', phone: null } });
    expect(
      parseOwnerInput(form({ name: 'Olive', email: 'olive@example.test', phone: '512 555 0100' })),
    ).toMatchObject({ ok: true, data: { phone: '512 555 0100' } });
  });

  it('need a name and an email that can be written to', () => {
    expect(parseOwnerInput(form({}))).toEqual({
      ok: false,
      errors: { name: 'Enter a name.', email: 'Enter a valid email.' },
    });
    for (const email of ['olive', 'olive@example', 'olive tran@example.test', 'a@b.c\nBcc: x@y.z'])
      expect(parseOwnerInput(form({ name: 'Olive', email })), email).toMatchObject({
        ok: false,
        errors: { email: 'Enter a valid email.' },
      });
    expect(
      parseOwnerInput(form({ name: 'Olive', email: 'olive@example.test', phone: 'call me' })),
    ).toEqual({ ok: false, errors: { phone: 'Enter a valid phone number.' } });
    expect(
      parseOwnerInput(form({ name: 'O'.repeat(121), email: 'olive@example.test' })),
    ).toMatchObject({ ok: false, errors: { name: expect.stringContaining('120 characters') } });
  });
});
