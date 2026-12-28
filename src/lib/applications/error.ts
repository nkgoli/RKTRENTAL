import type { ApplicationField } from './fields';

/** What whoever enters or changes an application reads when it doesn't work. */
export class ApplicationError extends Error {
  constructor(
    message: string,
    /** The field it is about. */
    public readonly field?: ApplicationField,
  ) {
    super(message);
  }
}
