import { describe, expect, it } from 'vitest';
import {
  contactLines,
  contactParts,
  fitted,
  isKnown,
  isSamePlace,
  needsName,
  oneLine,
} from '@/lib/company/core';
import { parseCompany } from '@/lib/company/input';
import { company } from '../support/company';

const address = '2100 Barton Springs Road,\nSuite 14\nAustin, TX 78704';
const phone = '(512) 555-0188';
const email = 'office@harborhomes.example';

describe('what a company says about itself', () => {
  it('is known once it is more than its name', () => {
    expect(isKnown(company())).toBe(false);
    const logo = { href: '/logo/one.png', width: 10, height: 10 };
    for (const said of [{ address }, { phone }, { email }, { logo }])
      expect(isKnown(company('Harbor Homes', said))).toBe(true);
  });

  it('has its address on one line, with a comma where a line ended', () => {
    expect(oneLine(address)).toBe('2100 Barton Springs Road, Suite 14, Austin, TX 78704');
    expect(oneLine('1 Main St')).toBe('1 Main St');
    expect(oneLine('1 Main St, \nAustin,')).toBe('1 Main St, Austin');
  });

  it('has a line for where it is and one for how to reach it', () => {
    const lines = (said: Parameters<typeof company>[1]) => contactLines(company('x', said));
    expect(lines({ address, phone, email })).toEqual([oneLine(address), `${phone} · ${email}`]);
    expect(lines({ phone })).toEqual([phone]);
    expect(lines({ email })).toEqual([email]);
    expect(lines({})).toEqual([]);
    // Each part stays whole where the lines are short.
    expect(contactParts(company('x', { address, phone, email }))).toEqual([
      ['2100 Barton Springs Road,', 'Suite 14,', 'Austin, TX 78704'],
      [`${phone} ·`, email],
    ]);
  });

  it('is at the same place however that is written', () => {
    expect(isSamePlace(address, '2100 Barton Springs Road, Suite 14, Austin TX 78704')).toBe(true);
    expect(isSamePlace('9 Cedar St.\nAustin', '9 cedar st, austin')).toBe(true);
    expect(isSamePlace(address, '2100 Barton Springs Road, Suite 15, Austin, TX 78704')).toBe(
      false,
    );
    expect(isSamePlace('9 Cedar St', '')).toBe(false);
  });
});

describe('a logo', () => {
  const room = { width: 200, height: 40 };
  it('fits where it is shown, in its own shape, and never grows', () => {
    expect(fitted({ width: 600, height: 100 }, room)).toEqual({ width: 200, height: 33 });
    expect(fitted({ width: 240, height: 240 }, room)).toEqual({ width: 40, height: 40 });
    expect(fitted({ width: 90, height: 20 }, room)).toEqual({ width: 90, height: 20 });
    // A line that is thinner than a dot is still a line.
    expect(fitted({ width: 640, height: 1 }, room)).toEqual({ width: 200, height: 1 });
  });

  it('is a sign rather than a name unless it is twice as wide as tall', () => {
    expect(needsName({ width: 240, height: 240 })).toBe(true);
    expect(needsName({ width: 199, height: 100 })).toBe(true);
    expect(needsName({ width: 200, height: 100 })).toBe(false);
  });
});

describe('what is typed about a company', () => {
  const read = (typed: Record<string, string>) => {
    const form = new FormData();
    for (const [name, value] of Object.entries(typed)) form.set(name, value);
    return parseCompany(form);
  };

  it('is kept tidy, and is none where nothing is typed', () => {
    expect(
      read({
        ...{
          name: '  Harbor   Homes ',
          phone: ' (512)  555-0188',
          email: ' Office@Harbor.Example ',
        },
        address: ' 9 Cedar  Row \r\n\r\n  Austin, TX 78702\n',
      }),
    ).toEqual({
      ok: true,
      data: {
        ...{ name: 'Harbor Homes', phone: '(512) 555-0188', email: 'office@harbor.example' },
        address: '9 Cedar Row\nAustin, TX 78702',
      },
    });
    const none = { name: '', address: null, phone: null, email: null };
    expect(read({})).toEqual({ ok: true, data: none });
    expect(read({ name: ' ', address: '\n \n', phone: ' ', email: ' ' })).toEqual({
      ok: true,
      data: none,
    });
  });

  it('says what is wrong with each of them', () => {
    const problems = (typed: Record<string, string>) => {
      const answer = read(typed);
      return answer.ok ? null : answer.problems;
    };
    expect(problems({ name: 'x'.repeat(121) })).toEqual({ name: 'Use up to 120 characters.' });
    expect(problems({ address: 'x'.repeat(201) })).toEqual({
      ...{ address: 'Use up to 200 characters.' },
    });
    for (const phone of ['12', `512 555 0188 ${'1 '.repeat(20)}`])
      expect(problems({ phone })).toEqual({ phone: 'Enter a valid phone number.' });
    expect(problems({ address: 'a\nb\nc\nd\ne', phone: 'call us', email: 'office' })).toEqual({
      ...{ address: 'Use up to 4 lines.', phone: 'Enter a valid phone number.' },
      email: 'Enter a valid email.',
    });
    // As much as fits is fine.
    const full = { name: 'x'.repeat(120), address: ['a', 'b', 'c', 'x'.repeat(194)].join('\n') };
    expect(problems(full)).toBeNull();
  });
});
