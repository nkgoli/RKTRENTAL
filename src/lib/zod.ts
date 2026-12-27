import { z } from 'zod';

/** What a value that isn't there says. The screens put their own words in its place. */
export const MISSING = 'Required';

/** What is wrong with a value, unless its schema says so itself. */
const words: z.core.$ZodErrorMap = (issue) => {
  switch (issue.code) {
    case 'invalid_type':
      if (issue.input === undefined) return MISSING;
      if (issue.expected === 'number') return 'Enter a number.';
      return issue.expected === 'int' ? 'Enter a whole number.' : undefined;
    case 'invalid_value':
      return issue.input === undefined ? MISSING : 'Choose one of the options.';
    case 'too_small':
      if (issue.origin === 'string')
        return issue.minimum === 1 ? 'This is empty.' : `Use ${issue.minimum} characters or more.`;
      if (issue.origin !== 'number') return undefined;
      return issue.inclusive
        ? `Enter ${issue.minimum} or more.`
        : `Enter more than ${issue.minimum}.`;
    case 'too_big':
      if (issue.origin === 'string') return `Use ${issue.maximum} characters or fewer.`;
      if (issue.origin !== 'number') return undefined;
      return issue.inclusive
        ? `Enter ${issue.maximum} or less.`
        : `Enter less than ${issue.maximum}.`;
  }
};

/** `jitless`: the pages may not run code that is put together from text, not even to try whether they may. */
z.config({ jitless: true, customError: words });

/** Import Zod from here, so that it is set up before a schema is made. */
export { z };
