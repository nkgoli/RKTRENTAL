/**
 * Words that keep people out of a home whom the law protects. Only the usual ones are known here:
 * finding none doesn't make an ad a good one, and some homes, like those for older people, may say
 * more. So it is only pointed out.
 */

const FAITHS =
  'christians?|catholics?|protestants?|muslims?|jews|jewish|hindus?|buddhists?|mormons?';
/** In the plural where one of them could be a color or a make: a kitchen can be all black. */
const ORIGINS =
  'whites|caucasians?|blacks|african[- ]americans?|asians|hispanics?|latin[oa]s?|mexicans?|indians|arabs?|europeans|americans';
const SEXES = 'males?|females?|men|women|ladies|gentlemen|girls|boys';
const PEOPLE = 'tenants?|renters?|people|persons?|applicants?|famil(?:y|ies)|households?|couples?';

const PROTECTED = [
  // Families with children.
  'no (?:kids?|child(?:ren)?|infants?|bab(?:y|ies)|toddlers?|teen(?:ager)?s?)',
  '(?:kids|children) (?:are )?not (?:allowed|accepted|permitted|welcome)',
  '(?:adults?|singles?|couples?)[- ]only',
  'only (?:adults|singles|couples)',
  `mature (?:adults?|${PEOPLE})`,
  'adult (?:building|community|complex|living)',
  'empty[- ]nesters?',
  'child[- ]free',
  // People with a disability, and the animals that help them.
  'no (?:wheelchairs?|disabled|handicapped|service (?:animals?|dogs?)|(?:emotional )?support animals?|esas?)',
  'able[- ]bodied',
  // Faith, origin and sex.
  `(?:${FAITHS}|${ORIGINS}|${SEXES}) (?:only|preferred)`,
  `(?:only|no|prefer) (?:${FAITHS}|${ORIGINS}|${SEXES})`,
  `(?:${FAITHS}|white|black|caucasian|hispanic|latin[oa]|mexican|asian) (?:${PEOPLE}|neighborhood|community)`,
  'english[- ](?:only|speaking|speakers?)(?: only)?',
  'must speak english',
  'no (?:immigrants?|foreigners?)',
  '(?:u\\.?s\\.? )?citizens only',
];
const VOUCHERS = [
  "(?:no|not accepting|(?:do not|don[’']t|won[’']t|will not) (?:accept|take)) (?:section ?8|(?:housing )?vouchers?|hud|housing assistance)",
  '(?:section ?8|vouchers?) (?:is |are )?not (?:accepted|allowed|welcome)',
];

const any = (phrases: string[]) => new RegExp(`\\b(?:${phrases.join('|')})\\b`, 'gi');

/** What an ad should rather not say, in a sentence for each. */
export function adWarnings(text: string): string[] {
  const words = text.replace(/\s+/g, ' ');
  const found = (phrases: string[], sentence: (phrase: string) => string) => {
    const seen = [...words.matchAll(any(phrases))].map(([phrase]) => phrase);
    return [...new Map(seen.map((phrase) => [phrase.toLowerCase(), phrase])).values()].map(
      (phrase) => sentence(phrase[0].toUpperCase() + phrase.slice(1)),
    );
  };
  return [
    ...found(PROTECTED, (phrase) => `“${phrase}” can break fair housing law.`),
    ...found(VOUCHERS, (phrase) => `“${phrase}” isn’t allowed in many states.`),
  ];
}
