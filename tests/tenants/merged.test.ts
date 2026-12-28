import { describe, expect, it } from 'vitest';
import {
  leftOver,
  looksLike,
  mergedDetails,
  mergedLogin,
  signsAnew,
  type EntryDetails,
} from '@/lib/tenants/merged';

const entry = (over: Partial<EntryDetails> = {}): EntryDetails => ({
  ...{ name: 'Kim Lee', email: null, phone: null },
  ...{ emergencyContactName: null, emergencyContactPhone: null },
  emergencyContactRelationship: null,
  ...over,
});
const ann = {
  ...{ emergencyContactName: 'Ann Lee', emergencyContactPhone: '(512) 555-0100' },
  emergencyContactRelationship: 'Sister',
};
const bo = { ...entry(), emergencyContactName: 'Bo Lee' };

describe('two entries of one tenant', () => {
  it('go by the chosen one, and take from the other what that lacks', () => {
    const into = entry({ email: 'kim@example.test' });
    const from = entry({
      name: 'Kim Li',
      email: 'old@example.test',
      phone: '512-555-0147',
      ...ann,
    });
    expect(mergedDetails(into, from)).toEqual({ ...into, phone: '512-555-0147', ...ann });
    expect(mergedDetails(from, into)).toEqual(from);
  });

  it('keep an emergency contact together, not one’s name with another’s number', () => {
    expect(mergedDetails(bo, entry(ann))).toMatchObject({
      ...{ emergencyContactName: 'Bo Lee', emergencyContactPhone: null },
      emergencyContactRelationship: null,
    });
    const number = entry({ emergencyContactPhone: '(512) 555-0199' });
    expect(mergedDetails(number, entry(ann))).toMatchObject({
      ...{ emergencyContactName: null, emergencyContactPhone: '(512) 555-0199' },
    });
    // How they are related alone says nobody.
    const related = entry({ emergencyContactRelationship: 'Friend' });
    expect(mergedDetails(related, entry(ann))).toMatchObject(ann);
  });

  it('leave in a note what would be lost', () => {
    const into = entry({ email: 'kim@example.test', phone: '(512) 555-0147' });
    const said = (from: EntryDetails) => leftOver(mergedDetails(into, from), from);
    expect(said(entry())).toBe('Kim Lee');
    // The same, written another way.
    expect(said(entry({ email: 'KIM@example.test ', phone: '+1 512.555.0147' }))).toBe('Kim Lee');
    expect(said(entry({ name: 'Kim Li', email: 'old@example.test', phone: '5125550199' }))).toBe(
      'Kim Li · old@example.test · 5125550199',
    );
    // Taken over, so nothing is lost.
    expect(said(entry(ann))).toBe('Kim Lee');
    const kept = { ...into, ...bo, email: into.email, phone: into.phone };
    const lost = (from: EntryDetails) => leftOver(mergedDetails(kept, from), from);
    expect(lost(entry(ann))).toBe('Kim Lee · Emergency contact: Ann Lee, Sister, (512) 555-0100');
    expect(lost(entry({ emergencyContactName: ' bo  LEE' }))).toBe('Kim Lee');
    expect(
      lost(entry({ emergencyContactName: 'Bo Lee', emergencyContactPhone: '512-555-0100' })),
    ).toBe('Kim Lee · Emergency contact: Bo Lee, 512-555-0100');
  });

  it('look alike by name, email or number', () => {
    const kim = entry({ email: 'kim@example.test', phone: '(512) 555-0147' });
    const like = (over: Partial<EntryDetails>) => looksLike(kim, entry({ name: 'K.', ...over }));
    expect(like({ name: ' kim  lee ' })).toBe(true);
    expect(like({ email: 'Kim@Example.test' })).toBe(true);
    expect(like({ phone: '+1 512 555 0147' })).toBe(true);
    expect(like({})).toBe(false);
    expect(like({ email: 'other@example.test', phone: '(512) 555-0148' })).toBe(false);
    // Nothing on either side is nothing in common.
    expect(looksLike(entry(), entry({ name: 'Bo' }))).toBe(false);
    expect(looksLike(entry({ phone: '12' }), entry({ name: 'Bo', phone: '12' }))).toBe(false);
  });

  it('sign in as the chosen one does, or as the only one who can', () => {
    const user = (id: string, passwordHash: string | null = null) => ({ id, passwordHash });
    const [login, other] = [user('login', 'hash'), user('other', 'hash')];
    const [invite, invited] = [user('invite'), user('invited')];
    expect(mergedLogin(login, other)).toBe(login);
    expect(mergedLogin(invite, other)).toBe(other);
    expect(mergedLogin(login, invite)).toBe(login);
    expect(mergedLogin(invite, invited)).toBe(invite);
    expect(mergedLogin(null, other)).toBe(other);
    expect(mergedLogin(null, invited)).toBe(invited);
    expect(mergedLogin(null, null)).toBeNull();
  });

  it('sign anew what waits for one of them and would call them something else', () => {
    const user = { id: 'kim', passwordHash: 'hash' };
    const kim = { name: 'Kim Lee', email: 'kim@example.test', user, waits: false };
    const waiting = { ...kim, waits: true };
    const other = { id: 'other', passwordHash: 'hash' };
    // Nothing waits, so nothing has to be signed.
    expect(signsAnew(kim, { ...kim, name: 'Kim Li', user: other })).toBe(false);
    // Only the entry that isn't chosen says something else.
    expect(signsAnew(waiting, { ...kim, name: 'Kim Li', user: other })).toBe(false);
    expect(signsAnew(kim, { ...waiting, name: 'Kim Li' })).toBe(true);
    expect(signsAnew(kim, { ...waiting, email: 'old@example.test' })).toBe(true);
    expect(signsAnew(kim, { ...waiting, user: other })).toBe(true);
    expect(signsAnew(kim, { ...waiting, email: ' KIM@example.test' })).toBe(false);
    // What the chosen one lacks comes from the other, and so stays as it was sent.
    expect(signsAnew({ ...kim, email: null, user: null }, waiting)).toBe(false);
    expect(signsAnew({ ...waiting, email: null, user: null }, kim)).toBe(true);
    expect(signsAnew({ ...waiting, user: null }, { ...kim, user: null })).toBe(false);
  });
});
