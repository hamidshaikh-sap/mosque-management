'use client';
import Link from 'next/link';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { addDays } from '@mosque/domain';
import { DayCompare } from '@/components/staff/day-compare';
import { Empty, Loaded, Note, PageHead, Panel } from '@/components/staff/kit';
import { Seal } from '@/components/staff/seal';
import { useSite } from '@/components/staff/shell';
import { dayQuery, daysQuery, draftsQuery, noticesQuery } from '@/lib/staff-queries';
import { dateText, shortDate, today } from '@/lib/staff-time';

/** What this person should do next, before anything else. */
export default function Overview() {
  const site = useSite();
  const times = site.may('timetable:read');
  const notices = site.may('content:read');
  return (
    <>
      <PageHead title="Today">{dateText(today())}</PageHead>
      {times && <Gaps />}
      <div className="grid gap-x-8 lg:grid-cols-2">
        {times && <Drafts />}
        {notices && <Notices />}
      </div>
      {times && <Now />}
      {!times && !notices && (
        <Panel title="What you can do here">
          <p>Your role covers the pages listed at the top. Choose one to start.</p>
        </Panel>
      )}
    </>
  );
}

const AHEAD = 14;
/** The first day that visitors would see without times. */
function Gaps() {
  const site = useSite();
  const days = useQuery(daysQuery(site.mosqueId, today(), AHEAD));
  const missing = (days.data?.items ?? []).filter((d) => d.status !== 'live');
  const [first] = missing;
  if (!first) return null;
  return (
    <div className="mb-6">
      <Note tone={first.date <= addDays(today(), 2) ? 'alert' : 'plain'}>
        <p>
          <strong>
            {missing.length} of the next {AHEAD} days {missing.length === 1 ? 'has' : 'have'} no
            approved times.
          </strong>{' '}
          The first is{' '}
          <Link href={`${site.base}/timetable/${first.date}`}>{dateText(first.date)}</Link>.
        </p>
      </Note>
    </div>
  );
}

function Drafts() {
  const site = useSite();
  const query = useInfiniteQuery(draftsQuery(site.mosqueId, 'submitted'));
  const mayDecide = site.may('timetable:approve');
  return (
    <Panel title="Times waiting">
      <Loaded query={query}>
        {({ pages }) => {
          const all = pages.flatMap((p) => p.items);
          const items = mayDecide ? all.filter((d) => !d.mine) : all;
          if (!items.length)
            return <Empty>{mayDecide ? 'Nothing waits for you.' : 'No drafts are waiting.'}</Empty>;
          return (
            <>
              <ul className="border-t border-line">
                {items.slice(0, 5).map((d) => (
                  <li key={d.id} className="flex items-center gap-3 border-b border-line py-2.5">
                    <Seal state="half" className="size-4 text-gold-ink" />
                    <span>
                      <Link className="font-semibold" href={`${site.base}/drafts/${d.id}`}>
                        {shortDate(d.date)}
                      </Link>
                      {d.action === 'withdraw' && ', take down'}, by {d.mine ? 'you' : d.author}
                    </span>
                  </li>
                ))}
              </ul>
              {items.length > 5 && (
                <Link className="button mt-4" href={`${site.base}/timetable`}>
                  See all of them
                </Link>
              )}
            </>
          );
        }}
      </Loaded>
    </Panel>
  );
}

function Notices() {
  const site = useSite();
  const query = useInfiniteQuery(noticesQuery(site.mosqueId));
  const mayDecide = site.may('content:approve');
  return (
    <Panel title="Notices waiting">
      <Loaded query={query}>
        {({ pages }) => {
          const now = new Date().toISOString();
          const items = pages
            .flatMap((p) => p.items)
            .filter(
              (n) =>
                n.status !== 'withdrawn' &&
                n.validUntil > now &&
                n.texts.some((t) => t.status === 'draft' && !(mayDecide && t.mine)),
            );
          if (!items.length)
            return (
              <Empty>{mayDecide ? 'Nothing waits for you.' : 'No notices are waiting.'}</Empty>
            );
          return (
            <ul className="border-t border-line">
              {items.slice(0, 5).map((n) => (
                <li key={n.id} className="flex items-center gap-3 border-b border-line py-2.5">
                  <Seal state="half" className="size-4 text-gold-ink" />
                  <Link className="font-semibold" href={`${site.base}/notices`}>
                    {n.texts.find((t) => t.language === 'en')?.title}
                  </Link>
                </li>
              ))}
            </ul>
          );
        }}
      </Loaded>
    </Panel>
  );
}

function Now() {
  const site = useSite();
  const day = useQuery(dayQuery(site.mosqueId, today()));
  return (
    <Panel title="What visitors see today">
      <Loaded query={day}>
        {(d) =>
          d.day ? (
            <DayCompare day={d.day} live={null} compared={false} />
          ) : (
            <Empty>No times are approved for today. Visitors see the office number instead.</Empty>
          )
        }
      </Loaded>
    </Panel>
  );
}
