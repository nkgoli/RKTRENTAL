/** Why something about a lease can't be done, in words for whoever asked, and the field it is about. */
export class LeaseServiceError extends Error {
  constructor(
    message: string,
    readonly field?: string,
  ) {
    super(message);
    this.name = 'LeaseServiceError';
  }
}

/** What a form says of it, beside the field it is about. The home itself is no field of a form. */
export function leaseProblems(error: unknown): {
  problems: Partial<Record<string, string>>;
  message?: string;
} {
  if (!(error instanceof LeaseServiceError)) throw error;
  return error.field && error.field !== 'unitId'
    ? { problems: { [error.field]: error.message } }
    : { problems: {}, message: error.message };
}
