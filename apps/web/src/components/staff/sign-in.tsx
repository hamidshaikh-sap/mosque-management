'use client';
import { signInLink } from '@/lib/staff-api';
import { Note } from './kit';

const PROBLEMS: Record<string, string> = {
  expired: 'That sign-in took too long or was already used. Start again.',
  failed:
    'The sign-in could not be confirmed. Start again. If it fails twice, ask your site administrator.',
  unavailable:
    'The sign-in service is not answering. Try again in a few minutes. Visitors still see the approved times. If a time must change now, use the office notice and call the backup custodian.',
  signed_out: 'You are signed out.',
};

export function SignIn({ problem }: { problem: string | null }) {
  const message = problem ? PROBLEMS[problem] : undefined;
  return (
    <div className="grid justify-items-start gap-4">
      <title>Sign in · Staff workspace</title>
      <h1 className="text-3xl">Sign in</h1>
      {message && <Note tone={problem === 'signed_out' ? 'plain' : 'alert'}>{message}</Note>}
      <p>
        This workspace is for people who prepare and approve times and notices for a mosque. You
        need an invitation, and a second sign-in step such as a phone app or a security key.
      </p>
      <a
        className="button button-main"
        // From its own page there is nothing to return to.
        href={problem === null ? signInLink() : '/v1/auth/login'}
      >
        Sign in
      </a>
      <p className="text-quiet">
        On a shared computer, sign out when you finish. The workspace signs you out after 30 minutes
        without use.
      </p>
    </div>
  );
}
