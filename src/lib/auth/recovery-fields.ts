export type RecoveryRequestState = {
  email: string;
  error?: string;
  sent?: boolean;
  attempt: number;
};
export type ResetErrors = { password?: string; confirmation?: string };
export type ResetPasswordState = { errors?: ResetErrors; error?: string; attempt: number };

export function validateRecoveryEmail(email: string): string | undefined {
  if (!email.trim()) return 'Enter your email address.';
  if (email.trim().length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))
    return 'Enter a valid email address.';
}

export function passwordProblem(password: string): string | undefined {
  if (password.length < 12) return 'Use at least 12 characters.';
  if (password.length > 128) return 'Use no more than 128 characters.';
}

export function validateResetPassword(password: string, confirmation: string): ResetErrors {
  const errors: ResetErrors = {};
  const problem = passwordProblem(password);
  if (problem) errors.password = problem;
  if (!confirmation) errors.confirmation = 'Enter your new password again.';
  else if (confirmation !== password) errors.confirmation = 'The passwords do not match.';
  return errors;
}
