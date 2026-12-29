'use client';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { isLocalDate } from '@mosque/domain';
import { DayEditor, type DraftBody } from '@/components/staff/day-editor';
import { Loaded, Note, PageHead } from '@/components/staff/kit';
import { useSite } from '@/components/staff/shell';
import { blankForm, formOf } from '@/lib/day-form';
import { api, ask, useDecisionKey, useWrite } from '@/lib/staff-api';
import { dayQuery, draftQuery, timetableKey } from '@/lib/staff-queries';
import { dateText } from '@/lib/staff-time';

export default function Edit() {
  const { date } = useParams<{ date: string }>();
  const site = useSite();
  const from = useSearchParams().get('from');
  const router = useRouter();
  const valid = isLocalDate(date);
  const live = useQuery({
    ...dayQuery(site.mosqueId, date),
    enabled: valid,
    // The form must not change under someone who is typing.
    refetchOnWindowFocus: false,
  });
  const earlier = useQuery({
    ...draftQuery(site.mosqueId, from ?? ''),
    enabled: valid && from !== null,
    refetchOnWindowFocus: false,
  });
  const keyFor = useDecisionKey();
  const send = useWrite(
    (body: DraftBody) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/drafts', {
          params: {
            path: { mosqueId: site.mosqueId },
            header: { 'idempotency-key': keyFor(body) },
          },
          body,
        }),
      ),
    {
      refresh: [timetableKey(site.mosqueId)],
      done: (draft) => router.push(`${site.base}/drafts/${draft.id}`),
    },
  );
  if (!valid)
    return <PageHead title="This is not a date">Choose a day from the timetable.</PageHead>;
  if (!site.may('timetable:draft'))
    return (
      <PageHead title="You cannot change times here">
        Your role checks times that others prepare. Ask your site administrator if this is wrong.
      </PageHead>
    );
  const waitForDraft = from !== null && earlier.isPending;
  return (
    <>
      <PageHead title={`Times for ${dateText(date)}`}>
        <Link href={`${site.base}/timetable/${date}`}>Back to this day</Link>
      </PageHead>
      <Loaded query={live}>
        {(d) => {
          if (waitForDraft) return <p role="status">Loading…</p>;
          const draft = earlier.data?.date === date ? earlier.data : null;
          return (
            <>
              {draft?.rejection && (
                <div className="mb-6">
                  <Note>
                    <p className="font-semibold">Your colleague sent this back:</p>
                    <p>{draft.rejection}</p>
                  </Note>
                </div>
              )}
              <DayEditor
                key={date}
                date={date}
                mosqueId={site.mosqueId}
                start={draft?.day ? formOf(draft.day) : d.day ? formOf(d.day) : blankForm(date)}
                liveSource={d.source?.reference ?? null}
                busy={send.isPending || send.isSuccess}
                refused={send.error}
                onSend={(body) => send.mutate(body)}
              />
            </>
          );
        }}
      </Loaded>
    </>
  );
}
