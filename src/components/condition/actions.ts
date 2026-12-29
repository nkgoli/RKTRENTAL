'use server';

import { after } from 'next/server';
import { requireRole } from '@/lib/auth/access';
import { personOf, type Person } from '@/lib/auth/person';
import { atFrom, ConditionError } from '@/lib/condition/core';
import { loadCondition, type ConditionView } from '@/lib/condition/load';
import { tellConfirmed, tellSigned } from '@/lib/condition/news';
import {
  addNote,
  addRoom,
  changeNote,
  confirmReport,
  moveEntry,
  moveRoom,
  notOnPaper,
  removeEntry,
  removeRoom,
  renameRoom,
  saveDay,
  signedOnPaper,
  startReport,
} from '@/lib/condition/store';
import { sessionChannel } from '@/lib/mail/channel';
import type { Answer } from '../look/act';

/** What both sides do with a report. Each action finds out for itself whether they may. */

async function saved(run: (person: Person) => Promise<unknown>): Promise<Answer> {
  const person = personOf(await requireRole('MANAGER', 'HELPER', 'TENANT'));
  if (!person) return { message: 'This is gone. Reload the page.' };
  try {
    await run(person);
    return { saved: true };
  } catch (error) {
    if (error instanceof ConditionError) return { message: error.message };
    throw error;
  }
}

export async function loadConditionAction(
  leaseId: string,
  at: string,
): Promise<ConditionView | null> {
  const person = personOf(await requireRole('MANAGER', 'HELPER', 'TENANT'));
  const which = atFrom(at);
  return person && which && loadCondition(person, String(leaseId), which);
}

export async function startReportAction(leaseId: string, at: string): Promise<Answer> {
  const which = atFrom(at);
  if (!which) return { message: 'This is gone. Reload the page.' };
  return saved((person) => startReport(person, String(leaseId), which));
}

export async function addRoomAction(reportId: string, name: string): Promise<Answer> {
  return saved((person) => addRoom(person, String(reportId), name));
}

export async function renameRoomAction(roomId: string, name: string): Promise<Answer> {
  return saved((person) => renameRoom(person, String(roomId), name));
}

export async function moveRoomAction(roomId: string, way: 'up' | 'down'): Promise<Answer> {
  return saved((person) => moveRoom(person, String(roomId), way === 'up' ? 'up' : 'down'));
}

export async function removeRoomAction(roomId: string): Promise<Answer> {
  return saved((person) => removeRoom(person, String(roomId)));
}

export async function addNoteAction(roomId: string, text: string): Promise<Answer> {
  return saved((person) => addNote(person, String(roomId), text));
}

export async function changeNoteAction(entryId: string, text: string): Promise<Answer> {
  return saved((person) => changeNote(person, String(entryId), text));
}

export async function moveEntryAction(entryId: string, roomId: string): Promise<Answer> {
  return saved((person) => moveEntry(person, String(entryId), String(roomId)));
}

export async function removeEntryAction(entryId: string): Promise<Answer> {
  return saved((person) => removeEntry(person, String(entryId)));
}

/** Without a day, the lease's counts again. */
export async function saveDayAction(reportId: string, day: string): Promise<Answer> {
  return saved((person) => saveDay(person, String(reportId), String(day)));
}

/** The other side hears of it by email, a moment after the page has its answer. */
function tellAfterwards(person: Person, reportId: string, tell: typeof tellConfirmed) {
  after(async () => {
    try {
      const channel = await sessionChannel(person);
      if (channel.mode !== 'off') await tell(person, reportId, channel);
    } catch (error) {
      console.error('An email about a condition report failed', error);
    }
  });
}

export async function confirmReportAction(reportId: string, seen: number): Promise<Answer> {
  return saved(async (person) => {
    const id = String(reportId);
    await confirmReport(person, id, Number(seen));
    tellAfterwards(person, id, tellConfirmed);
  });
}

export async function signedOnPaperAction(
  reportId: string,
  seen: number,
  names: string[],
  day: string,
): Promise<Answer> {
  return saved(async (person) => {
    const id = String(reportId);
    const signed = { names: [names].flat().map(String), day: String(day) };
    await signedOnPaper(person, id, Number(seen), signed);
    tellAfterwards(person, id, tellSigned);
  });
}

export async function notOnPaperAction(reportId: string): Promise<Answer> {
  return saved((person) => notOnPaper(person, String(reportId)));
}
