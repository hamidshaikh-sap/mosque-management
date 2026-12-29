'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { CaseReviewResult } from '@mosque/contracts';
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
import { Private } from '@/components/staff/private';
import { useSite } from '@/components/staff/shell';
import { api, ask, shown, useDecisionKey, useWrite, type Shape } from '@/lib/staff-api';
import {
  RESULT,
  reviewedCaseQuery,
  reviewEntriesQuery,
  reviewKey,
  reviewsKey,
} from '@/lib/staff-care';
import { useStaffForm } from '@/lib/staff-form';

interface Path {
  mosqueId: string;
  reviewId: string;
}
export default function OneReview() {
  return (
    <Private title="Review">
      <Review />
    </Private>
  );
}

function Review() {
  const { reviewId } = useParams<{ reviewId: string }>();
  const { mosqueId, base } = useSite();
  const path = { mosqueId, reviewId };
  const query = useQuery(reviewedCaseQuery(mosqueId, reviewId));
  const entries = useInfiniteQuery(reviewEntriesQuery(mosqueId, reviewId));
  const open = shown(query);
  return (
    <>
      <PageHead title={open ? `Review: ${open.name ?? ''}` : 'Review'} tab="Review">
        <Link href={`${base}/reviews`}>All reviews</Link>
      </PageHead>
      <Loaded query={query}>
        {(file) => (
          <div className="grid items-start gap-x-8 lg:grid-cols-[2fr_3fr]">
            <div>
              <SafeToCall file={file} query={query} />
              <Release path={path} />
            </div>
            <div>
              <EarlierAnswers file={file} />
              <CaseEntries
                query={entries}
                refresh={[reviewKey(mosqueId, reviewId)]}
                add={(body, key) =>
                  ask(
                    api.POST('/v1/mosques/{mosqueId}/reviews/{reviewId}/entries', {
                      params: { path, header: { 'idempotency-key': key } },
                      body,
                    }),
                  )
                }
              />
              <Finish path={path} />
            </div>
          </div>
        )}
      </Loaded>
    </>
  );
}

function Finish({ path }: { path: Path }) {
  const { base } = useSite();
  const router = useRouter();
  const keyFor = useDecisionKey();
  const [open, setOpen] = useState(false);
  const send = useWrite(
    (body: Shape<'CaseReviewResult'>) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/reviews/{reviewId}/result', {
          params: { path, header: { 'idempotency-key': keyFor(body) } },
          body,
        }),
      ),
    { refresh: [reviewsKey(path.mosqueId)], done: () => router.replace(`${base}/reviews`) },
  );
  const form = useStaffForm<
    { result: string; reason: string; told: boolean },
    Shape<'CaseReviewResult'>
  >(
    CaseReviewResult,
    { result: '', reason: '', told: false },
    {
      refused: send.error,
      shape: ({ told, ...rest }) => (rest.result === 'stands' ? { ...rest, told } : rest),
    },
  );
  const { errors } = form.formState;
  return (
    <Panel title="Finish this review">
      {!open ? (
        <button type="button" className="button" onClick={() => setOpen(true)}>
          Finish this review
        </button>
      ) : (
        <form noValidate onSubmit={(e) => void form.handleSubmit((b) => send.mutate(b))(e)}>
          <ChoiceField
            type="radio"
            legend="What you decide"
            options={[
              ['stands', RESULT.stands, 'Nobody can ask for another review of it.'],
              ['again', RESULT.again, 'The care lead gives it to a volunteer, who calls again.'],
            ]}
            {...form.register('result')}
            error={errors.result && 'Choose one.'}
          />
          <AreaField
            label="Why"
            hint="The next volunteer can read this. The person who asked cannot, so tell them yourself if it is safe to call."
            rows={5}
            maxLength={2000}
            autoComplete="off"
            {...form.register('reason')}
            error={errors.reason?.message}
          />
          {form.watch('result') === 'stands' && (
            <CheckField
              label="I told them that the answer stands"
              hint="If you leave this empty, their page asks them to call the mosque."
              {...form.register('told')}
            />
          )}
          <Buttons act="Finish it now" send={send} onDone={() => setOpen(false)} />
        </form>
      )}
    </Panel>
  );
}

function Release({ path }: { path: Path }) {
  const { base } = useSite();
  const router = useRouter();
  const release = useWrite(
    () => ask(api.POST('/v1/mosques/{mosqueId}/reviews/{reviewId}/release', { params: { path } })),
    { refresh: [reviewsKey(path.mosqueId)], done: () => router.replace(`${base}/reviews`) },
  );
  return (
    <Panel title="Not for you?">
      <p className="mb-3">Give it back if you know the family or have no time.</p>
      <Confirm
        open="Give it back"
        title="Give this review back?"
        act="Give it back now"
        busy={release.isPending}
        run={() => release.mutateAsync(undefined)}
      >
        <p>It closes for you at once, and another reviewer can take it.</p>
      </Confirm>
    </Panel>
  );
}
