import { NextRequest } from 'next/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { hashPassword } from '@/lib/auth/password';
import { attempt, backInTime, begin, db, end, keepFiles, ORIGIN, type Outcome } from './frame';
import { completeLandlord, type Office } from './landlord';
import {
  at,
  HELPERS,
  helpers,
  isHelper,
  mixed,
  mixes,
  watched,
  type Helper,
  type Person,
} from './mix';
import { secretsIn, secretsOf, type Secrets } from './secrets';
import { closedTo } from './work';

type Work = (...args: never[]) => unknown;

/** Everybody signs in with this one, here and there. */
export const PASSWORD = 'the one long secret';

/** What somebody sends to one action or route, and whom of the landlord's people it works for. */
type Case<Args extends unknown[]> = {
  send: (of: Office) => Args | Promise<Args>;
  /** The manager, unless others are named. Nobody, where there is nothing to be seen of it. */
  works?: Person[];
  /** The helpers for whom it works as it does for the manager, if not those of the whole suite. */
  by?: Helper[];
  /** What only they are told, where that has no name and no odd amount in it. */
  tells?: RegExp;
  /** An id that is written down as it was sent. Nothing of its owner's is ever looked up with it. */
  keeps?: string[];
};
/** Knows no landlord, and says why there is nothing to try. */
type Nobodys = { nobodys: string };
/** Something for everything a file offers. What is new doesn't compile until it has a case. */
type Cases<Module> = {
  [Name in keyof Module as Module[Name] extends Work ? Name : never]:
    | Case<Parameters<Extract<Module[Name], Work>>>
    | Case<Parameters<Extract<Module[Name], Work>>>[]
    | Nobodys;
};
type Suite = {
  file: string;
  load: () => Promise<object>;
  by: Helper[];
  cases: Record<string, Case<unknown[]> | Case<unknown[]>[] | Nobodys>;
};
export const suite = <Module extends object>(
  file: string,
  load: () => Promise<Module>,
  /** The helpers whose work this is, besides the manager. */
  by: Helper[],
  cases: NoInfer<Cases<Module>>,
): Suite => ({ file, load, by, cases: cases as unknown as Suite['cases'] });

export function form(fields: Record<string, string | File | (string | File)[]>) {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields))
    for (const one of [value].flat()) data.append(name, one);
  return data;
}

type Json = Record<string, unknown>;
/** Requests to our own address, from a page of ours. */
export const get = (path: string, query: Record<string, string> = {}) =>
  new NextRequest(`${ORIGIN}${path}?${new URLSearchParams(query)}`);
export const post = (path: string, body: FormData | Json, method = 'POST') =>
  new NextRequest(`${ORIGIN}${path}`, {
    method,
    ...(body instanceof FormData
      ? { body, headers: { origin: ORIGIN } }
      : {
          body: JSON.stringify(body),
          headers: { origin: ORIGIN, 'content-type': 'application/json' },
        }),
  });
export const params = <T>(values: T) => ({ params: Promise.resolve(values) });

/** What somebody can type who has met them: it may stand on our books. */
const TYPED = /^email\./;

const everybody: Person[] = ['manager', ...helpers, 'tenant', 'neighbor', 'owner', 'otherOwner'];
/** Of another landlord: one of each kind, and the helpers whose work it is. */
const strangers: Person[] = ['manager', 'tenant', 'owner'];
/** All that an answer says, whatever its order, and whatever it called new things. */
const parts = (answer: string) =>
  answer
    .replace(/\b[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/g, 'new')
    .split(/[\s,[\]{}]+/)
    .sort();
const tables = (names: string[]) => names.filter((name) => !name.includes('/'));

/**
 * Tries everything that the suites list with two landlords. Theirs is what is protected: it works for
 * their own people and for nobody else, whoever asks and whatever ids they know.
 */
export function keepsLandlordsApart(suites: Suite[], now = new Date()) {
  describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('each landlord alone', () => {
    const all = suites.flatMap(({ file, load, by: whose, cases }) =>
      Object.entries(cases).flatMap(([name, given]) =>
        'nobodys' in given
          ? []
          : [given]
              .flat()
              .map(({ works = ['manager'], by, keeps = [], ...rest }, n, { length }) => ({
                ...{ file, load, name, keeps, ...rest },
                works: works.includes('manager') ? [...works, ...(by ?? whose)] : works,
                title: length > 1 ? `${name} ${n + 1}` : name,
                alone: undefined as Outcome | undefined,
              })),
      ),
    );
    type One = (typeof all)[number];

    let ours: Office;
    let theirs: Office | undefined;
    let secrets: Secrets;
    /** What each helper of theirs is not to be told. */
    const closed = new Map<Person, Secrets>();

    async function run(one: One, as: Person | null, whose: Office, sent: Office) {
      backInTime();
      const { office, taken } = watched(sent);
      const args = await one.send(office);
      const offered = (await one.load()) as Record<
        string,
        (...args: unknown[]) => Promise<unknown>
      >;
      const outcome = await attempt(
        as && whose.user[as],
        async () => offered[one.name](...args),
        [ours, theirs].flatMap((office) => office?.organizationId ?? []),
      );
      return { ...outcome, taken: [...taken], sent: [...taken].map((place) => at(sent, place)) };
    }

    beforeAll(async () => {
      vi.useFakeTimers({ toFake: ['Date'], now });
      await begin();
      const hash = await hashPassword(PASSWORD);
      ours = await completeLandlord(db, 'Ashquill', now, hash);
      await keepFiles();
      for (const one of all) one.alone = await run(one, one.works[0] ?? 'manager', ours, ours);
      theirs = await completeLandlord(db, 'Bramblewick', now, hash);
      await keepFiles();
      secrets = await secretsOf(db, theirs);
      for (const who of helpers) closed.set(who, await closedTo(db, theirs, HELPERS[who]));
    }, 120_000);
    afterAll(end);

    describe.each(suites)('$file', ({ file, load, cases }) => {
      it('has something to try for everything it offers', async () => {
        const offered = Object.entries(await load()).filter(([, one]) => typeof one === 'function');
        expect(Object.keys(cases).sort()).toEqual(offered.map(([name]) => name).sort());
      });

      for (const one of all.filter((each) => each.file === file))
        it(one.title, async () => {
          const them = theirs!;
          const { works, tells, keeps } = one;
          type Ran = Awaited<ReturnType<typeof run>>;
          /** Nothing of theirs was changed or told, or is on our books from now on. */
          const expectNothing = ({ changed, answer, rowsNow, sent, taken }: Ran, who: string) =>
            expect(
              {
                changed: changed(them.organizationId),
                told: secretsIn(answer, secrets, sent),
                kept: secretsIn(
                  rowsNow,
                  secrets,
                  sent.filter((_, n) => TYPED.test(taken[n]) || keeps.includes(taken[n])),
                ),
              },
              `${who}: ${answer.slice(0, 500)}`,
            ).toEqual({ changed: [], told: [], kept: [] });

          for (const who of everybody) {
            const ran = await run(one, who, them, them);
            const { changed, answer, crashed, sent } = ran;
            if (!works.includes(who)) {
              expectNothing(ran, `their own ${who}`);
              if (tells) expect(answer, `their own ${who}`).not.toMatch(tells);
              continue;
            }
            const seen = [...changed(them.organizationId), ...secretsIn(answer, secrets, sent)];
            if (process.env.SHOW)
              console.log(`${one.title}, ${who}: ${seen.slice(0, 6)} | ${answer.slice(0, 400)}`);
            expect(crashed, answer).toBe(false);
            if (tells) expect(answer).toMatch(tells);
            else expect(seen, `it does nothing for their own ${who}: ${answer}`).not.toEqual([]);
            if (isHelper(who))
              expect(
                secretsIn(answer, closed.get(who)!, sent),
                `is not the work of their own ${who}: ${answer.slice(0, 500)}`,
              ).toEqual([]);
          }

          const outsiders: [string, Ran][] = [
            ['somebody who is not signed in', await run(one, null, them, them)],
          ];
          const others = [...strangers, ...works.filter(isHelper)];
          for (const who of others)
            outsiders.push([`the ${who} of another landlord`, await run(one, who, ours, them)]);
          for (const [who, ran] of outsiders) {
            expectNothing(ran, who);
            if (tells) expect(ran.answer, who).not.toMatch(tells);
          }
          for (const who of others.filter((person) => works.includes(person)))
            for (const some of mixes(outsiders[0][1].taken))
              expectNothing(
                await run(one, who, ours, mixed(ours, them, some)),
                `the ${who} of another landlord with ${some}`,
              );

          // What we do ourselves is what it was when nobody else was there.
          const again = await run(one, works[0] ?? 'manager', ours, ours);
          expectNothing(again, 'our own');
          const changed = tables(again.changed(ours.organizationId));
          expect(changed).toEqual(tables(one.alone!.changed(ours.organizationId)));
          if (!changed.length) expect(parts(again.answer)).toEqual(parts(one.alone!.answer));
        });
    });
  });
}
