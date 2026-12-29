'use client';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { localClockAt, localDateAt, UK_ZONE } from '@mosque/domain';
import { myChildNotesQuery, myChildQuery, myChildrenQuery } from '@/lib/education';
import { longDate, ltr, type T } from '@/lib/format';
import type { Shape } from '@/lib/staff-api';
import { Fresh, Loading, ShowMore, SignedIn, Trouble } from './member';

type Record = Shape<'MyChildRecord'>;
const dayOf = (t: T, instant: string) => longDate(t, localDateAt(Date.parse(instant), UK_ZONE));
/** A link lasts through its last day, which ends at the next midnight. */
const lastDay = (t: T, until: string) => longDate(t, localDateAt(Date.parse(until) - 1, UK_ZONE));

/** On the account page. Most members have no child here, so it stays away for them. */
export function MyChildren() {
  const t = useTranslations('children');
  const list = useQuery(myChildrenQuery);
  if (!list.data?.items.length && !list.error) return null;
  return (
    <section>
      <h2 className="mb-3 text-2xl">{t('title')}</h2>
      <Trouble error={list.error} />
      <ul className="divide-y divide-line border-line [&:not(:empty)]:border-y">
        {list.data?.items.map((c) => (
          <li key={c.id}>
            <a href={`/account/children/${c.id}`} className="block py-3">
              <bdi className="text-lg font-semibold">{c.name}</bdi>
              {c.site && (
                <>
                  {' · '}
                  <bdi>{c.site.name}</bdi>
                </>
              )}
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function MyChild({ childId }: { childId: string }) {
  const t = useTranslations();
  return (
    <Fresh>
      <SignedIn invite={t('account.signIn')}>{() => <OneChild childId={childId} />}</SignedIn>
      <p className="mt-10">
        <a className="button" href="/account">
          {t('children.back')}
        </a>
      </p>
    </Fresh>
  );
}

function OneChild({ childId }: { childId: string }) {
  const t = useTranslations();
  const query = useQuery(myChildQuery(childId));
  if (query.isPending) return <Loading />;
  // A link that ended leaves nothing on the screen, also when this page was open.
  if (query.error || !query.data) return <Trouble error={query.error} />;
  const child = query.data;
  return (
    <>
      <h2 className="text-2xl">
        <bdi>{child.name}</bdi>
      </h2>
      {child.site && (
        <p>
          <a href={`/m/${child.site.slug}`}>
            <bdi>{child.site.name}</bdi>
          </a>
        </p>
      )}
      <p className="mt-1 mb-8 text-quiet">
        {t('children.until', { date: lastDay(t, child.until) })}
      </p>
      <div className="grid gap-10 lg:grid-cols-[3fr_2fr]">
        <div className="grid content-start gap-10">
          <Classes record={child} />
          <Notes childId={childId} />
        </div>
        <Attendance record={child} />
      </div>
    </>
  );
}

function Classes({ record }: { record: Record }) {
  const t = useTranslations();
  const names = new Intl.ListFormat(useLocale());
  const current = record.classes.filter((c) => c.current);
  const before = record.classes.filter((c) => !c.current);
  return (
    <section>
      <h3 className="mb-2 text-xl">{t('children.classes')}</h3>
      {!current.length && <p>{t('children.noClass')}</p>}
      {current.map((c) => (
        <div key={c.id} className="border-t border-line py-3">
          <h4 className="text-lg">
            <bdi>{c.name}</bdi>
          </h4>
          <p>
            {t('children.meets', {
              days: names.format(c.weekdays.map((d) => t(`date.days.${d}` as 'date.days.1'))),
              time: ltr(c.time),
              place: `\u2068${c.place}\u2069`,
            })}
          </p>
          <h5 className="mt-2 font-semibold">{t('children.next')}</h5>
          {!c.next.length && <p>{t('children.noLesson')}</p>}
          <ul>
            {c.next.map((l) => (
              <li key={l.id} className="py-0.5">
                {l.cancelled ? <s>{dayOf(t, l.startsAt)}</s> : dayOf(t, l.startsAt)}
                {' · '}
                {l.cancelled ? (
                  <strong className="text-alert">{t('children.cancelled')}</strong>
                ) : (
                  ltr(localClockAt(Date.parse(l.startsAt), UK_ZONE))
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {before.length > 0 && (
        <p className="mt-2 text-quiet">
          {t('children.before', {
            names: names.format(before.map((c) => `\u2068${c.name}\u2069`)),
          })}
        </p>
      )}
    </section>
  );
}

function Attendance({ record }: { record: Record }) {
  const t = useTranslations();
  return (
    <section>
      <h3 className="mb-2 text-xl">{t('children.attendance')}</h3>
      {!record.marks.length && <p>{t('children.noMarks')}</p>}
      <ul className="divide-y divide-line border-line [&:not(:empty)]:border-y">
        {record.marks.map((m) => (
          <li key={`${m.startsAt} ${m.className}`} className="flex justify-between gap-4 py-2">
            <span>
              {dayOf(t, m.startsAt)}
              {record.classes.length > 1 && (
                <bdi className="block text-[0.93em] text-quiet">{m.className}</bdi>
              )}
            </span>
            <span className="font-semibold">{t(`children.mark.${m.mark}`)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Notes({ childId }: { childId: string }) {
  const t = useTranslations();
  const query = useInfiniteQuery(myChildNotesQuery(childId));
  const notes = query.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <section>
      <h3 className="mb-2 text-xl">{t('children.notes')}</h3>
      {query.isPending && <Loading />}
      <Trouble error={query.error} />
      {query.data && !notes.length && <p>{t('children.noNotes')}</p>}
      <ul className="divide-y divide-line border-line [&:not(:empty)]:border-y">
        {notes.map((n) => (
          <li key={n.id} className="py-3">
            <p className="text-[0.93em] text-quiet">
              <bdi>{n.className}</bdi> · {dayOf(t, n.writtenAt)}
            </p>
            {/* Teachers write in the language they share with the family. */}
            <p dir="auto" className="mt-1 whitespace-pre-line">
              {n.body}
            </p>
          </li>
        ))}
      </ul>
      <ShowMore query={query}>{t('account.older')}</ShowMore>
    </section>
  );
}
