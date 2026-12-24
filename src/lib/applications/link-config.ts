import {
  createInvitationToken,
  invitationOrigin,
  InvitationError,
  type InvitationEnvironment,
} from './invitation-policy';

/** Why no links to apply can be made; empty when they can. An invitation checks the same. */
export function invitationLinkConfigurationError(env: InvitationEnvironment = process.env) {
  try {
    invitationOrigin(env);
    createInvitationToken(env);
    return '';
  } catch (error) {
    return error instanceof InvitationError ? error.message : 'Links to apply aren’t available.';
  }
}
