'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Confirm, Empty, Loaded, More, PageHead, Refusal, Submit } from '@/components/staff/kit';
import { useSite } from '@/components/staff/shell';
import { api, ask, useWrite, type Shape } from '@/lib/staff-api';
import { reviewsKey, reviewsQuery } from '@/lib/staff-care';
import { momentText } from '@/lib/staff-time';

export default function Reviews() {
  const { mosqueId } = useSite();
  const reviews = useInfiniteQuery(reviewsQuery(mosqueId));
  return (
    <>
      <PageHead title="Case reviews">
        Somebody asked for a second look at an answer. Please finish each one within seven days. You
        cannot take one if you had the case, or if you wrote the review down.
      </PageHead>
      <Loaded query={reviews}>
        {({ pages }) => {
          const all = pages.flatMap((p) => p.items);
          if (!all.length) return <Empty>No review is waiting.</Empty>;
          return (
            <>
              <ul className="divide-y divide-line rounded-md border border-line bg-white">
                {all.map((r) => (
                  <OneReview key={r.id} review={r} />
                ))}
              </ul>
              <More query={reviews} />
            </>
          );
        }}
      </Loaded>
    </>
  );
}

function OneReview({ review: r }: { review: Shape<'CaseReview'> }) {
  const { mosqueId, base } = useSite();
  const router = useRouter();
  const href = `${base}/reviews/${r.id}`;
  const take = useWrite(
    (over: boolean) =>
      ask(
        api.POST('/v1/mosques/{mosqueId}/reviews/{reviewId}/take', {
          params: { path: { mosqueId, reviewId: r.id } },
          body: { over },
        }),
      ),
    { refresh: [reviewsKey(mosqueId)], done: () => router.push(href) },
  );
  const asked = momentText(r.askedAt);
  return (
    <li className="p-4 sm:px-5">
      <h2 className="text-lg">
        {r.mine ? <Link href={href}>Asked {asked}</Link> : `Asked ${asked}`}
      </h2>
      <p className="text-quiet">
        {r.byPhone ? 'By phone. ' : ''}
        {r.mine
          ? 'You have it.'
          : r.takenBy
            ? `${r.takenBy} has it since ${momentText(r.takenAt ?? r.askedAt)}.`
            : 'Nobody has it yet. You see whose it is after you take it.'}
      </p>
      {!r.mine && (
        <div className="mt-2">
          {r.takenBy ? (
            <Confirm
              open={
                <>
                  Take it over<span className="sr-only">: asked {asked}</span>
                </>
              }
              title={`Take this review over from ${r.takenBy}?`}
              act="Take it over now"
              busy={take.isPending}
              run={() => take.mutateAsync(true)}
            >
              <p>Do this when they are away. It closes for them at once.</p>
            </Confirm>
          ) : (
            <>
              <Submit type="button" busy={take.isPending} onClick={() => take.mutate(false)}>
                Take it<span className="sr-only">: asked {asked}</span>
              </Submit>
              <div className="mt-3 empty:hidden">
                <Refusal error={take.error} />
              </div>
            </>
          )}
        </div>
      )}
    </li>
  );
}
