'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { CaseDecisionInput } from '@mosque/contracts';
import { CARE_OUTCOMES } from '@mosque/domain';
import { CaseEntries, EarlierAnswers, SafeToCall } from '@/components/staff/case-file';
import {
  AreaField,
  Buttons,
  CheckField,
  ChoiceField,
  Confirm,
  Loaded,
  PageHead,
  Panel,
} from '@/components/staff/kit';
import { useSite } from '@/components/staff/shell';
import { api, ask, useDecisionKey, useWrite, type Shape } from '@/lib/staff-api';
import {
  callText,
  caseEntriesQuery,
  caseKey,
  casesKey,
  factsText,
  myCaseQuery,
  OUTCOME,
  type CaseFile,
} from '@/lib/staff-care';
import { useStaffForm } from '@/lib/staff-form';

export default function OneCase() {
  const { requestId } = useParams<{ requestId: string }>();
  const { mosqueId, base } = useSite();
  const path = { mosqueId, requestId };
  const query = useQuery(myCaseQuery(mosqueId, requestId));
  const entries = useInfiniteQuery(caseEntriesQuery(mosqueId, requestId));
  return (
    <>
      <PageHead title={query.data?.name ?? 'Your case'}>
        {query.data && (
          <p>
            {callText(query.data)}
            {query.data.late && <strong className="text-alert"> · Late</strong>}
          </p>
        )}
        <Link href={`${base}/cases`}>All your cases</Link>
      </PageHead>
      <Loaded query={query}>
        {(file) => (
          <div className="grid items-start gap-x-8 lg:grid-cols-[2fr_3fr]">
            <div>
              <SafeToCall file={file} />
              <Panel title="What they told us">
                <p>Safe times: {factsText(file)}</p>
                {file.byPhone && <p>They called, and the care lead wrote this down for them.</p>}
              </Panel>
              <GiveBack path={path} name={file.name ?? ''} />
            </div>
            <div>
              <CaseEntries
                query={entries}
                refresh={[caseKey(mosqueId, requestId)]}
                add={(body, key) =>
                  ask(
                    api.POST('/v1/mosques/{mosqueId}/cases/{requestId}/entries', {
                      params: { path, header: { 'idempotency-key': key } },
                      body,
                    }),
                  )
                }
              />
              <Finish path={path} file={file} />
              <EarlierAnswers file={file} />
            </div>
          </div>
        )}
      </Loaded>
    </>
  );
}

interface Path {
  mosqueId: string;
  requestId: string;
}
function Finish({ path, file }: { path: Path; file: CaseFile }) {
  const { base } = useSite();
  const router = useRouter();
  const keyFor = useDecisionKey();
  const [open, setOpen] = useState(false);
  const send = useWrite(
    (body: Shape<'CaseDecisionInput'>) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/cases/{requestId}/decision', {
          params: { path, header: { 'idempotency-key': keyFor(body) } },
          body,
        }),
      ),
    // This page would only say that the case is closed for you now.
    { refresh: [casesKey(path.mosqueId)], done: () => router.replace(`${base}/cases`) },
  );
  const form = useStaffForm<
    { outcome: string; reason: string; told: boolean },
    Shape<'CaseDecisionInput'>
  >(CaseDecisionInput, { outcome: '', reason: '', told: false }, { refused: send.error });
  const { errors } = form.formState;
  return (
    <Panel title="Finish this case">
      <p className="max-w-2xl">
        You can finish after you have spoken to them, or after three calls that nobody answered.{' '}
        {file.spoke
          ? 'You have spoken to them.'
          : `So far: ${file.noAnswers === 1 ? '1 call' : `${file.noAnswers} calls`} without an answer.`}
      </p>
      {!open ? (
        <button type="button" className="button mt-3" onClick={() => setOpen(true)}>
          Finish this case
        </button>
      ) : (
        <form
          noValidate
          className="mt-4"
          onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}
        >
          <ChoiceField
            type="radio"
            legend="What came of it"
            options={CARE_OUTCOMES.map((o) => [o, OUTCOME[o]] as const)}
            {...form.register('outcome')}
            error={errors.outcome && 'Choose one.'}
          />
          <AreaField
            label="Why"
            hint="For a reviewer. The person who asked cannot read it, so tell them yourself."
            rows={5}
            maxLength={2000}
            autoComplete="off"
            {...form.register('reason')}
            error={errors.reason?.message}
          />
          <CheckField label="I told them the answer" {...form.register('told')} />
          <p className="mb-3 text-quiet">
            The case closes for you at once. They can ask for a review for 28 days.
          </p>
          <Buttons act="Finish it now" send={send} onDone={() => setOpen(false)} />
        </form>
      )}
    </Panel>
  );
}

function GiveBack({ path, name }: { path: Path; name: string }) {
  const { base } = useSite();
  const router = useRouter();
  const give = useWrite(
    () => ask(api.POST('/v1/mosques/{mosqueId}/cases/{requestId}/return', { params: { path } })),
    { refresh: [casesKey(path.mosqueId)], done: () => router.replace(`${base}/cases`) },
  );
  return (
    <Panel title="Not for you?">
      <p className="mb-3">
        Give it back if you know the family, if you have no time, or if you are not the right
        person. You do not have to explain.
      </p>
      <Confirm
        open="Give it back"
        title={`Give the case of ${name} back?`}
        act="Give it back now"
        busy={give.isPending}
        run={() => give.mutateAsync(undefined)}
      >
        <p>It closes for you at once, and the care lead gives it to somebody else.</p>
      </Confirm>
    </Panel>
  );
}
