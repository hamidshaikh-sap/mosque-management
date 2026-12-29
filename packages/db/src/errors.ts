export type AccessCode =
  | 'unauthenticated'
  | 'mfa_required'
  | 'step_up_required'
  | 'forbidden'
  | 'suspended'
  | 'module_disabled';

/** Raised before any site data is read. The message is safe to show. */
export class AccessError extends Error {
  constructor(readonly code: AccessCode) {
    super(MESSAGES[code]);
    this.name = 'AccessError';
  }
}

const MESSAGES: Record<AccessCode, string> = {
  unauthenticated: 'Please sign in.',
  mfa_required: 'Sign in with a second factor to use staff tools.',
  step_up_required: 'Please confirm it is you by signing in again.',
  forbidden: 'You do not have access to this. Ask your site administrator.',
  suspended: 'This mosque is suspended. Contact the network team.',
  module_disabled: 'This service is not switched on for this mosque.',
};
