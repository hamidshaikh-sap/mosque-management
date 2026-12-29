'use client';
import { useState, type ReactNode } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { HelpInput, HelpServiceInput } from '@mosque/contracts';
import { CARE_VOICES } from '@mosque/domain';
import { ClockField } from '@/components/staff/clock-field';
import {
  Buttons,
  CheckField,
  ChoiceField,
  Confirm,
  Empty,
  Loaded,
  More,
  Note,
  PageHead,
  Panel,
  SelectField,
  TextField,
} from '@/components/staff/kit';
import { Private } from '@/components/staff/private';
import { useSite } from '@/components/staff/shell';
import { NAMES } from '@/i18n/names';
import { tidyTime } from '@/lib/day-form';
import { api, ask, shown, useDecisionKey, useWrite, type Shape } from '@/lib/staff-api';
import {
  callText,
  careKey,
  caseworkersQuery,
  factsText,
  lateText,
  requestsQuery,
  settingsQuery,
  VOICE,
  type HelpRequest,
} from '@/lib/staff-care';
import { DAY_NAMES, daysText } from '@/lib/staff-education';
import { useStaffForm } from '@/lib/staff-form';
import { momentText } from '@/lib/staff-time';

const DAYS = DAY_NAMES.map((name, i) => [String(i + 1), name] as const);

export default function PrivateHelp() {
  return (
    <Private title="Private help">
      <Help />
    </Private>
  );
}

function Help() {
  const { mosqueId } = useSite();
  const settings = useQuery(settingsQuery(mosqueId));
  const hours = shown(settings)?.service;
  const [writing, setWriting] = useState(false);
  return (
    <>
      <PageHead
        title="Private help"
        action={
          !writing &&
          hours && (
            <button type="button" className="button button-main" onClick={() => setWriting(true)}>
              Write down a request
            </button>
          )
        }
      >
        Give each request to one volunteer, never to a relative or a friend of the family. That is
        why you see the name. The number and the notes are for the volunteer alone.
      </PageHead>
      {writing && hours && <WriteDown hours={hours} onDone={() => setWriting(false)} />}
      <Requests view="open" />
      <Loaded query={settings}>{(data) => <Hours settings={data} />}</Loaded>
      <Requests view="finished" />
    </>
  );
}

function Requests({ view }: { view: 'open' | 'finished' }) {
  const { mosqueId } = useSite();
  const requests = useInfiniteQuery(requestsQuery(mosqueId, view));
  const [chosen, setChosen] = useState<ReadonlySet<string> | null>(null);
  const choose = (id: string, on: boolean) =>
    setChosen(
      (now) => new Set(on ? [...(now ?? []), id] : [...(now ?? [])].filter((c) => c !== id)),
    );
  return (
    <Panel title={view === 'open' ? 'Open requests' : 'Finished'}>
      <Loaded query={requests}>
        {({ pages }) => {
          const all = pages.flatMap((p) => p.items);
          if (!all.length)
            return <Empty>{view === 'open' ? 'Nobody is waiting.' : 'Nothing is finished.'}</Empty>;
          return (
            <>
              {view === 'open' && all.length > 1 && !chosen && (
                <button type="button" className="button mb-4" onClick={() => setChosen(new Set())}>
                  Take several back
                </button>
              )}
              {chosen && (
                <TakeSeveral
                  requests={all.filter((r) => chosen.has(r.id))}
                  onDone={() => setChosen(null)}
                />
              )}
              <ul className="divide-y divide-line border-y border-line">
                {all.map((r) =>
                  view === 'open' ? (
                    <OpenRequest key={r.id} request={r}>
                      {chosen && (
                        <CheckField
                          label={`Take back: ${r.name ?? ''}, asked ${momentText(r.askedAt)}`}
                          checked={chosen.has(r.id)}
                          onChange={(e) => choose(r.id, e.target.checked)}
                        />
                      )}
                    </OpenRequest>
                  ) : (
                    <Finished key={r.id} request={r} />
                  ),
                )}
              </ul>
              <More query={requests} />
            </>
          );
        }}
      </Loaded>
    </Panel>
  );
}

const takeBack = (mosqueId: string, requestId: string) =>
  ask(
    api.POST('/v1/mosques/{mosqueId}/help-requests/{requestId}/withdrawal', {
      params: { path: { mosqueId, requestId } },
    }),
  );

/** When somebody fills the form with invented names, one by one takes too long. */
function TakeSeveral({ requests, onDone }: { requests: HelpRequest[]; onDone: () => void }) {
  const { mosqueId } = useSite();
  const count = requests.length;
  const back = useWrite(
    async () => {
      for (const { id } of requests) await takeBack(mosqueId, id);
    },
    { refresh: [careKey(mosqueId)], done: onDone },
  );
  return (
    <div className="mb-4">
      <p className="mb-3 max-w-2xl">
        For requests that nobody real has made, or for people who told you that they need no call.
        Tick each one.
      </p>
      <div className="flex flex-wrap gap-3">
        {count > 0 && (
          <Confirm
            open={`Take back what is ticked: ${count}`}
            title={`Take ${count === 1 ? '1 request' : `${count} requests`} back?`}
            act="Take them back now"
            busy={back.isPending}
            run={() => back.mutateAsync(undefined)}
          >
            <p>
              {requests.map((r) => r.name).join(', ')}. These names and numbers are erased at once,
              and nobody calls.
            </p>
          </Confirm>
        )}
        <button type="button" className="button" onClick={onDone}>
          Go back
        </button>
      </div>
    </div>
  );
}

function OpenRequest({ request: r, children }: { request: HelpRequest; children: ReactNode }) {
  const { mosqueId } = useSite();
  const [giving, setGiving] = useState(false);
  const name = r.name ?? '';
  const inReview = r.stage === 'review';
  const back = useWrite(() => takeBack(mosqueId, r.id), { refresh: [careKey(mosqueId)] });
  return (
    <li className="py-4">
      {children}
      <h3 className="text-lg">{name}</h3>
      <p>
        {inReview ? 'Somebody else looks at the answer again' : callText(r)}
        {r.late && <strong className="text-alert">{lateText(r)}</strong>}
      </p>
      <p className="text-quiet">Safe times: {factsText(r)}</p>
      {inReview && !r.reviewers.length && (
        <p className="mt-1">
          <strong className="text-alert">
            Nobody can take this review, because every reviewer had the case. A site administrator
            can invite another one.
          </strong>
        </p>
      )}
      {!inReview && (
        <p className="mt-1">
          {!r.holder && <strong>Nobody has it yet.</strong>}
          {r.holder?.hasAccess && <>{r.holder.name} has it.</>}
          {r.holder && !r.holder.hasAccess && (
            <strong className="text-alert">
              {r.holder.name} has it, and can no longer open it. Give it to somebody else.
            </strong>
          )}
        </p>
      )}
      {giving && !inReview ? (
        <Give request={r} onDone={() => setGiving(false)} />
      ) : (
        <div className="mt-2 flex flex-wrap gap-3">
          {!inReview && (
            <button
              type="button"
              className={`button ${r.holder?.hasAccess ? '' : 'button-main'}`}
              onClick={() => setGiving(true)}
            >
              {r.holder ? 'Give it to somebody else' : 'Give it to a volunteer'}
              <span className="sr-only">: {name}</span>
            </button>
          )}
          <Confirm
            open={
              <>
                They need no call<span className="sr-only">: {name}</span>
              </>
            }
            title={`Take the request of ${name} back?`}
            act="Take it back now"
            busy={back.isPending}
            run={() => back.mutateAsync(undefined)}
          >
            <p>
              Only when they have told you so themselves. Their name, their number and the notes are
              erased at once.
            </p>
          </Confirm>
        </div>
      )}
    </li>
  );
}

function Give({ request: r, onDone }: { request: HelpRequest; onDone: () => void }) {
  const { mosqueId } = useSite();
  const people = useInfiniteQuery(caseworkersQuery(mosqueId));
  const [personId, setPersonId] = useState('');
  const send = useWrite(
    () =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/help-requests/{requestId}/assignment', {
          params: { path: { mosqueId, requestId: r.id } },
          body: { personId },
        }),
      ),
    { refresh: [careKey(mosqueId)], done: onDone },
  );
  return (
    <Loaded query={people}>
      {({ pages }) => {
        const all = pages.flatMap((p) => p.items).filter((p) => p.id !== r.holder?.id);
        if (!all.length)
          return (
            <Note>
              No other volunteer has access. A site administrator can invite one as a caseworker.
            </Note>
          );
        return (
          <form
            className="mt-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (personId && !send.isPending) send.mutate(undefined);
            }}
          >
            <SelectField
              label={`Volunteer for ${r.name ?? ''}`}
              hint={r.voice === 'either' ? undefined : `${VOICE[r.voice]}.`}
              required
              value={personId}
              onChange={(e) => setPersonId(e.target.value)}
            >
              <option value="">Choose…</option>
              {all.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.cases === 1 ? '1 case' : `${p.cases} cases`} now
                  {r.hadIt.includes(p.id) && ', had this one before'})
                </option>
              ))}
            </SelectField>

            <More query={people} />
            {personId && !r.reviewers.some((id) => id !== personId) && (
              <div className="mb-4 max-w-2xl">
                <Note>
                  After this, nobody could review the answer, because every reviewer would have had
                  the case. Choose somebody else, or ask a site administrator to invite another
                  reviewer.
                </Note>
              </div>
            )}
            <Buttons act="Give it now" send={send} onDone={onDone} />
          </form>
        );
      }}
    </Loaded>
  );
}

function Finished({ request: r }: { request: HelpRequest }) {
  const { mosqueId } = useSite();
  const review = useWrite(
    () =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/help-requests/{requestId}/review', {
          params: { path: { mosqueId, requestId: r.id } },
        }),
      ),
    { refresh: [careKey(mosqueId)] },
  );
  const when = r.closedAt ? momentText(r.closedAt) : '';
  return (
    <li className="py-3">
      <h3 className="text-lg">{r.name ?? 'Taken back, so the name is erased'}</h3>
      <p className="text-quiet">
        {r.stage === 'withdrawn' ? 'Asked' : 'Finished'}{' '}
        {r.stage === 'withdrawn' ? momentText(r.askedAt) : when}.
        {r.reviewUntil && ` They can ask for a review until ${momentText(r.reviewUntil)}.`}
      </p>
      {r.told === false && (
        <p>
          <strong>They have not been told the answer.</strong> Their page asks them to call. If they
          do, ask for a review for them, and the reviewer tells them.
        </p>
      )}
      {r.reviewUntil && (
        <div className="mt-2">
          <Confirm
            open={
              <>
                They ask for a review<span className="sr-only">: {r.name}</span>
              </>
            }
            title={`Ask for a review for ${r.name ?? ''}?`}
            act="Ask for it now"
            busy={review.isPending}
            run={() => review.mutateAsync(undefined)}
          >
            <p>
              Only when they have asked you. Somebody who did not have the case looks at the answer
              again.
            </p>
          </Confirm>
        </div>
      )}
      <details className="mt-1">
        <summary className="min-h-11 cursor-pointer py-2 underline underline-offset-4">
          They want it erased<span className="sr-only"> : {r.name}</span>
        </summary>
        <p className="max-w-2xl">
          Everything goes one year after the end. For sooner, give this number, and not the name, to
          whoever runs the platform: <span className="clock break-all">{r.id}</span>
        </p>
      </details>
    </li>
  );
}

interface TypedRequest {
  name: string;
  phone: string;
  language: string;
  voice: string;
  days: string[];
  from: string;
  to: string;
}
function WriteDown({ hours, onDone }: { hours: Shape<'HelpServiceInput'>; onDone: () => void }) {
  const { mosqueId } = useSite();
  const keyFor = useDecisionKey();
  const send = useWrite(
    (body: Shape<'HelpInput'>) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/help-requests', {
          params: { path: { mosqueId }, header: { 'idempotency-key': keyFor(body) } },
          body,
        }),
      ),
    { refresh: [careKey(mosqueId)] },
  );
  const form = useStaffForm<TypedRequest, Shape<'HelpInput'>>(
    HelpInput,
    {
      name: '',
      phone: '',
      language: 'en',
      voice: 'either',
      days: [],
      from: hours.opens,
      to: hours.closes,
    },
    {
      refused: send.error,
      shape: ({ days, from, to, ...rest }) => ({
        ...rest,
        safe: { days: days.map(Number), from: tidyTime(from), to: tidyTime(to) },
      }),
    },
  );
  const errors = form.formState.errors as {
    name?: { message?: string };
    phone?: { message?: string };
    safe?: Partial<Record<'days' | 'from' | 'to', { message?: string }>>;
  };
  if (send.data)
    return (
      <Panel title="Read this out to them">
        <p dir="ltr" className="clock my-1 text-3xl font-semibold tracking-wider">
          {send.data.reference}
        </p>
        <p className="max-w-2xl">
          With this reference they can follow the request on the website, take it back or ask for a
          review. It is shown only now. We aim to call them by {momentText(send.data.callBy)}.
        </p>
        <p className="mt-3">
          The volunteer will call this number. Read it back to them too:{' '}
          <strong dir="ltr" className="clock">
            {form.getValues('phone')}
          </strong>
        </p>
        <button type="button" className="button mt-3" onClick={onDone}>
          They have written it down
        </button>
      </Panel>
    );
  return (
    <Panel title="Write down a request">
      <p className="mb-4 max-w-2xl">
        For somebody who called. Do not ask why, and do not write it anywhere. The volunteer talks
        about it with them.
      </p>
      <form noValidate onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}>
        <TextField
          label="What should we call them?"
          hint="Any name they like. If somebody else answers, we ask only for this name."
          maxLength={40}
          {...form.register('name')}
          error={errors.name?.message}
        />
        <TextField
          label="Their phone number"
          type="tel"
          maxLength={20}
          {...form.register('phone')}
          error={errors.phone?.message}
        />
        <ChoiceField
          type="checkbox"
          legend="On which days is a call safe?"
          options={DAYS.filter(([day]) => hours.weekdays.includes(Number(day)))}
          inline
          {...form.register('days')}
          error={errors.safe?.days?.message}
        />
        <div className="flex flex-wrap gap-x-6">
          <ClockField
            form={form}
            name="from"
            date=""
            value={form.watch('from')}
            label="From"
            error={errors.safe?.from?.message}
          />
          <ClockField
            form={form}
            name="to"
            date=""
            value={form.watch('to')}
            label="Until"
            error={errors.safe?.to?.message}
          />
        </div>
        <SelectField label="Who should call them?" {...form.register('voice')}>
          {CARE_VOICES.map((v) => (
            <option key={v} value={v}>
              {VOICE[v]}
            </option>
          ))}
        </SelectField>
        <SelectField label="Language for the call" {...form.register('language')}>
          {Object.entries(NAMES).map(([code, own]) => (
            <option key={code} value={code} lang={code}>
              {own}
            </option>
          ))}
        </SelectField>
        <Buttons act="Save the request" send={send} onDone={onDone} />
      </form>
    </Panel>
  );
}

function Hours({ settings }: { settings: Shape<'HelpSettings'> }) {
  const [changing, setChanging] = useState(false);
  const { service, caseworkers, reviewers, ready, full } = settings;
  return (
    <Panel title="Hours and people">
      {service ? (
        <p>
          {daysText(service.weekdays)}, {service.opens} to {service.closes}. Number: {service.phone}
          . We aim to call within {service.replyDays === 1 ? '1 day' : `${service.replyDays} days`}{' '}
          when somebody is there.
        </p>
      ) : (
        <p>No hours are saved, so the page shows only the number of the office.</p>
      )}
      <p className="mt-1">
        People now: {caseworkers === 1 ? '1 volunteer' : `${caseworkers} volunteers`},{' '}
        {reviewers === 1 ? '1 reviewer' : `${reviewers} reviewers`}.
      </p>
      <div className="my-3 max-w-2xl">
        {ready && service?.accepting && full ? (
          <Note tone="alert">
            The form is closed, because 100 requests from it wait. It opens again by itself when
            fewer do. If the names look invented, take them back together.
          </Note>
        ) : ready ? (
          <Note tone={service?.accepting ? 'good' : 'plain'}>
            {service?.accepting
              ? 'The form is open to everybody.'
              : 'The form is closed. The page shows only the number.'}
          </Note>
        ) : (
          <Note tone="alert">
            {service?.accepting
              ? 'The form is still closed, and opens by itself when nobody is missing.'
              : 'The form is closed.'}{' '}
            It needs a care lead, a volunteer who is somebody else, and a reviewer who is not that
            volunteer. A site administrator can invite them.
          </Note>
        )}
      </div>
      {changing ? (
        <ChangeHours service={service} onDone={() => setChanging(false)} />
      ) : (
        <button type="button" className="button" onClick={() => setChanging(true)}>
          {service ? 'Change hours, or open or close the form' : 'Write down the hours'}
        </button>
      )}
    </Panel>
  );
}

interface TypedHours {
  phone: string;
  weekdays: string[];
  opens: string;
  closes: string;
  replyDays: string;
  accepting: boolean;
}
function ChangeHours({
  service,
  onDone,
}: {
  service: Shape<'HelpServiceInput'> | null;
  onDone: () => void;
}) {
  const { mosqueId } = useSite();
  const save = useWrite(
    (body: Shape<'HelpServiceInput'>) =>
      ask(api.PUT('/v1/mosques/{mosqueId}/help-service', { params: { path: { mosqueId } }, body })),
    { refresh: [careKey(mosqueId)], done: onDone },
  );
  const form = useStaffForm<TypedHours, Shape<'HelpServiceInput'>>(
    HelpServiceInput,
    {
      phone: service?.phone ?? '',
      weekdays: (service?.weekdays ?? []).map(String),
      opens: service?.opens ?? '',
      closes: service?.closes ?? '',
      replyDays: String(service?.replyDays ?? 1),
      accepting: service?.accepting ?? false,
    },
    {
      refused: save.error,
      shape: ({ weekdays, opens, closes, replyDays, ...rest }) => ({
        ...rest,
        weekdays: weekdays.map(Number),
        opens: tidyTime(opens),
        closes: tidyTime(closes),
        replyDays: Number(replyDays),
      }),
    },
  );
  const { errors } = form.formState;
  return (
    <form noValidate onSubmit={(e) => void form.handleSubmit((b) => save.mutate(b))(e)}>
      <TextField
        label="Number to call"
        hint="Somebody answers it at these hours who knows what private help is."
        type="tel"
        maxLength={20}
        {...form.register('phone')}
        error={errors.phone?.message}
      />
      <ChoiceField
        type="checkbox"
        legend="Days when somebody is there"
        options={DAYS}
        inline
        {...form.register('weekdays')}
        error={errors.weekdays && (errors.weekdays.message ?? 'Choose at least one day.')}
      />
      <div className="flex flex-wrap gap-x-6">
        <ClockField
          form={form}
          name="opens"
          date=""
          value={form.watch('opens')}
          label="From (UK time)"
          error={errors.opens?.message}
        />
        <ClockField
          form={form}
          name="closes"
          date=""
          value={form.watch('closes')}
          label="Until (UK time)"
          error={errors.closes?.message}
        />
      </div>
      <SelectField
        label="Call within"
        hint="Only days when somebody is there count. Promise less than you can do."
        {...form.register('replyDays')}
      >
        {[1, 2, 3, 4, 5].map((n) => (
          <option key={n} value={n}>
            {n === 1 ? '1 day' : `${n} days`}
          </option>
        ))}
      </SelectField>
      <CheckField
        label="The form is open"
        hint="Close it when you are away. People still see the number, and can follow a request."
        {...form.register('accepting')}
      />
      <Buttons act="Save the hours" send={save} onDone={onDone} />
    </form>
  );
}
