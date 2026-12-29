'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Empty, Loaded, More, PageHead, Panel } from '@/components/staff/kit';
import { useSite } from '@/components/staff/shell';
import { myClassesQuery, myLessonsQuery, timesText } from '@/lib/staff-education';
import { spanText } from '@/lib/staff-time';

export default function YourClass() {
  const { classId } = useParams<{ classId: string }>();
  const { mosqueId, base } = useSite();
  const classes = useInfiniteQuery(myClassesQuery(mosqueId));
  const klass = classes.data?.pages.flatMap((p) => p.items).find((c) => c.id === classId);
  return (
    <>
      <PageHead title={klass?.name ?? 'Your class'}>
        {klass && <p>{timesText(klass)}.</p>}
        <Link href={`${base}/teaching`}>All your classes</Link>
      </PageHead>
      <div className="grid gap-x-8 lg:grid-cols-2">
        <Lessons classId={classId} past={false} />
        <Lessons classId={classId} past />
      </div>
    </>
  );
}

function Lessons({ classId, past }: { classId: string; past: boolean }) {
  const { mosqueId, base } = useSite();
  const lessons = useInfiniteQuery(myLessonsQuery(mosqueId, classId, past));
  return (
    <Panel title={past ? 'Lessons that have begun' : 'Coming lessons'}>
      <Loaded query={lessons}>
        {({ pages }) => {
          const all = pages.flatMap((p) => p.items);
          if (!all.length)
            return <Empty>{past ? 'No lesson has begun.' : 'No lesson is left.'}</Empty>;
          return (
            <>
              <ul className="divide-y divide-line border-y border-line">
                {all.map((l) => (
                  <li key={l.id}>
                    <Link
                      href={`${base}/teaching/${classId}/lessons/${l.id}`}
                      className="flex min-h-12 flex-wrap items-center gap-x-3"
                    >
                      {spanText(l.startsAt, l.endsAt)}
                      {l.cancelled && <strong className="text-alert">Cancelled</strong>}
                    </Link>
                  </li>
                ))}
              </ul>
              <More query={lessons} />
            </>
          );
        }}
      </Loaded>
    </Panel>
  );
}
