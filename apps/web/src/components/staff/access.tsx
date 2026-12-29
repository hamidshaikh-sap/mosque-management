'use client';
import { useState } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { InvitationInput } from '@mosque/contracts';
import { addDays, ROLES, type Role } from '@mosque/domain';
import { useWrite, type Shape } from '@/lib/staff-api';
import { useStaffForm } from '@/lib/staff-form';
import { endOfDate, lastDateBefore, shortDate, today } from '@/lib/staff-time';
import {
  Confirm,
  DateField,
  Empty,
  Loaded,
  Note,
  Panel,
  Refusal,
  SelectField,
  Submit,
  TextField,
} from './kit';

type Grant = Shape<'GrantView'>;
type Offer = Shape<'InvitationView'>;
type Invite = Shape<'InvitationInput'>;

/** What each role may do, in the words of the person who gives it. */
export const ROLE_TEXT: Record<Role, [string, string]> = {
  network_admin: ['Network administrator', 'Checks operators and lists mosques.'],
  network_support: ['Network support', 'Sees which mosques are up to date.'],
  operator_admin: ['Operator administrator', 'Appoints the site administrators of its mosques.'],
  site_admin: ['Site administrator', 'Gives access here, and keeps the mosque’s details.'],
  timetable_editor: ['Timetable editor', 'Prepares times. Cannot approve their own.'],
  timetable_approver: [
    'Timetable approver',
    'Checks times against the source and makes them live.',
  ],
  content_editor: ['Notice writer', 'Writes and translates notices.'],
  content_approver: ['Notice approver', 'Approves notices that others wrote.'],
  coordinator: ['Community coordinator', 'Runs registration, shifts and appointments.'],
  caretaker: ['Caretaker', 'Manages rooms, equipment and repairs.'],
  teacher: ['Teacher', 'Takes attendance and notes progress for their own classes.'],
  safeguarding_lead: ['Safeguarding lead', 'Checks who may act for a child.'],
  care_lead: ['Care lead', 'Receives private requests for help and assigns them.'],
  caseworker: ['Caseworker', 'Works only on requests assigned to them.'],
  care_reviewer: ['Care reviewer', 'Reviews decisions and hears appeals.'],
  treasurer: ['Treasurer', 'Prepares funds, claims and payments.'],
  finance_reviewer: ['Finance reviewer', 'Approves what the treasurer prepared.'],
};

export interface AccessCalls {
  key: unknown[];
  invite: (body: Invite, place: string) => Promise<Shape<'InvitationCreated'>>;
  revoke: (grantId: string) => Promise<unknown>;
  cancel: (invitationId: string) => Promise<unknown>;
}

/** Who has access and who was offered it. Used by a mosque, an operator and the network. */
export function Access({
  query,
  calls,
  roles,
  places,
  inviteTitle,
}: {
  query: UseQueryResult<Shape<'AccessList'>>;
  calls: AccessCalls;
  roles: Role[];
  /** The mosques to choose from, when an invitation must name one. */
  places?: { id: string; name: string }[];
  inviteTitle: string;
}) {
  const [now] = useState(Date.now);
  const placeName = (id: string | null) => places?.find((p) => p.id === id)?.name;
  return (
    <Loaded query={query}>
      {({ grants, invitations }) => {
        const live = grants.filter((g) => !g.revokedAt && Date.parse(g.expiresAt) > now);
        const ended = grants.filter((g) => !live.includes(g));
        return (
          <>
            <Panel title="Who has access">
              {live.length === 0 ? (
                <Empty>Nobody has access yet.</Empty>
              ) : (
                <ul>
                  {live.map((g) => (
                    <OneGrant
                      key={g.id}
                      grant={g}
                      place={placeName(g.mosqueId)}
                      calls={calls}
                      mine={roles}
                      now={now}
                    />
                  ))}
                </ul>
              )}
            </Panel>
            {invitations.length > 0 && (
              <Panel title="Invited, not yet joined">
                <ul>
                  {invitations.map((i) => (
                    <OneOffer
                      key={i.id}
                      offer={i}
                      place={placeName(i.mosqueId)}
                      calls={calls}
                      mine={roles}
                    />
                  ))}
                </ul>
              </Panel>
            )}
            <InviteForm
              calls={calls}
              roles={roles}
              title={inviteTitle}
              {...(places ? { places } : {})}
            />
            {ended.length > 0 && (
              <details className="mb-6">
                <summary className="min-h-11 cursor-pointer py-2 font-semibold">
                  Access that has ended ({ended.length})
                </summary>
                <ul>
                  {ended.map((g) => (
                    <li key={g.id} className="border-b border-line py-2 text-quiet">
                      {g.person}, {ROLE_TEXT[g.role][0]}.{' '}
                      {g.revokedAt
                        ? `Removed ${shortDate(lastDateBefore(g.revokedAt))}`
                        : `Ended ${shortDate(lastDateBefore(g.expiresAt))}`}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        );
      }}
    </Loaded>
  );
}

const SOON = 30 * 86_400_000;

function OneGrant({
  grant: g,
  place,
  calls,
  mine,
  now,
}: {
  grant: Grant;
  place: string | undefined;
  calls: AccessCalls;
  mine: Role[];
  now: number;
}) {
  const end = useWrite(() => calls.revoke(g.id), { refresh: [calls.key, ['me']] });
  return (
    <li className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-line py-3">
      <div className="min-w-60 flex-1">
        <strong>{g.person}</strong>
        {g.mine && ' (you)'}
        <span className="block">
          {ROLE_TEXT[g.role][0]}
          {place && ` at ${place}`}
        </span>
        <span className="block text-[0.93em] text-quiet">
          Until {shortDate(lastDateBefore(g.expiresAt))}
          {Date.parse(g.expiresAt) - now < SOON && (
            <strong className="text-alert"> · ends soon, send a new invitation</strong>
          )}
          . Reason: {g.reason}
        </span>
      </div>
      {(mine.includes(g.role) || g.mine) && (
        <Confirm
          open={
            <>
              Remove<span className="sr-only"> {g.person}</span>
            </>
          }
          title={g.mine ? 'Remove your own access?' : `Remove ${g.person}?`}
          act="Remove access"
          busy={end.isPending}
          run={() => end.mutateAsync(undefined)}
        >
          <p>
            {g.mine ? 'You lose' : 'They lose'} the role {ROLE_TEXT[g.role][0]} at once, on every
            device. Work already done stays in the record.
          </p>
        </Confirm>
      )}
    </li>
  );
}

function OneOffer({
  offer,
  place,
  calls,
  mine,
}: {
  offer: Offer;
  place: string | undefined;
  calls: AccessCalls;
  mine: Role[];
}) {
  const stop = useWrite(() => calls.cancel(offer.id), { refresh: [calls.key] });
  return (
    <li className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-line py-3">
      <div className="min-w-60 flex-1">
        <strong className="break-all">{offer.email}</strong>
        <span className="block">
          {ROLE_TEXT[offer.role][0]}
          {place && ` at ${place}`}
        </span>
        <span className="block text-[0.93em] text-quiet">
          Invited by {offer.invitedBy}. The link works until{' '}
          {shortDate(lastDateBefore(offer.expiresAt))}.
        </span>
      </div>
      {mine.includes(offer.role) && (
        <Confirm
          open={
            <>
              Cancel<span className="sr-only"> the invitation for {offer.email}</span>
            </>
          }
          title="Cancel this invitation?"
          act="Cancel the invitation"
          busy={stop.isPending}
          run={() => stop.mutateAsync(undefined)}
        >
          <p>The link stops working at once.</p>
        </Confirm>
      )}
    </li>
  );
}

interface Typed {
  role: Role;
  email: string;
  reason: string;
  until: string;
  place: string;
}
function InviteForm({
  calls,
  roles,
  places,
  title,
}: {
  calls: AccessCalls;
  roles: Role[];
  places?: { id: string; name: string }[];
  title: string;
}) {
  const [created, setCreated] = useState<{ link: string; email: string; until: string } | null>(
    null,
  );
  const send = useWrite(
    ({ body, place }: { body: Invite; place: string }) => calls.invite(body, place),
    {
      refresh: [calls.key],
      done: ({ link, expiresAt }, { body }) => {
        setCreated({ link, email: body.email, until: expiresAt });
        form.reset();
      },
    },
  );
  const [first] = roles;
  const form = useStaffForm<Typed, Invite>(
    InvitationInput,
    {
      role: first ?? 'timetable_editor',
      email: '',
      reason: '',
      until: addDays(today(), 364),
      place: places?.[0]?.id ?? '',
    },
    {
      refused: send.error,
      shape: ({ until, place: _place, email, ...rest }) => ({
        ...rest,
        email: email.trim(),
        grantExpiresAt: endOfDate(until),
      }),
    },
  );
  const { errors } = form.formState;
  const role = form.watch('role');
  const ends = (errors as Record<string, { message?: string } | undefined>).grantExpiresAt;
  if (places?.length === 0) return null;
  return (
    <Panel title={title}>
      {created && <NewLink {...created} />}
      <form
        noValidate
        onSubmit={(e) =>
          void form.handleSubmit((body) => send.mutate({ body, place: form.getValues('place') }))(e)
        }
      >
        {places && (
          <SelectField label="Mosque" {...form.register('place')}>
            {places.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </SelectField>
        )}
        {roles.length > 1 && (
          <SelectField label="Role" hint={ROLE_TEXT[role][1]} {...form.register('role')}>
            {roles.map((r) => (
              <option key={r} value={r}>
                {ROLE_TEXT[r][0]}
              </option>
            ))}
          </SelectField>
        )}
        <TextField
          type="email"
          label="Their email address"
          hint="They must sign in with this address."
          {...form.register('email')}
          error={errors.email?.message}
        />
        <TextField
          label="Why they need it"
          hint="Kept in the record. Such as “Prepares the monthly timetable”."
          maxLength={300}
          {...form.register('reason')}
          error={errors.reason?.message}
        />
        <DateField
          chosen={form.watch('until')}
          label="Access ends after"
          hint="One year at most. Check then whether they still need it."
          {...form.register('until')}
          error={ends && 'Choose a date within the next year.'}
        />
        <Refusal error={send.error} />
        <div className="mt-3">
          <Submit busy={send.isPending}>Create the invitation link</Submit>
        </div>
      </form>
    </Panel>
  );
}

/** The link is shown once and never stored in a readable form. */
function NewLink({ link, email, until }: { link: string; email: string; until: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mb-5">
      <Note tone="good">
        <p className="font-semibold">Send this link to {email} yourself.</p>
        <p>
          It works once, until {shortDate(lastDateBefore(until))}. It is shown only now, so copy it
          before you leave this page. Do not post it in a group.
        </p>
        <p className="my-2 rounded border border-line bg-white p-2 text-[0.93em] break-all">
          {link}
        </p>
        <button
          type="button"
          className="button"
          onClick={() =>
            void navigator.clipboard.writeText(link).then(
              () => setCopied(true),
              () => setCopied(false),
            )
          }
        >
          {copied ? 'Copied' : 'Copy the link'}
        </button>
      </Note>
    </div>
  );
}

/** A site administrator gives every role at the mosque except their own. */
export const SITE_ROLES = (Object.keys(ROLES) as Role[]).filter(
  (r) => ROLES[r] === 'mosque' && r !== 'site_admin',
);
