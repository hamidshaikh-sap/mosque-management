'use client';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { localClockAt, localDateAt } from '@mosque/domain';
import { MINE, openShiftsQuery, useNow, type MyShift } from '@/lib/community';
import { longDate, ltr } from '@/lib/format';
import { api, ask, useWrite, type Shape } from '@/lib/staff-api';
import { Ask, Fresh, Loading, ShowMore, SignedIn, Trouble } from './member';

export const ShiftBoard = ({ slug, zone }: { slug: string; zone: string }) => (
  <Fresh>
    <Board slug={slug} zone={zone} />
  </Fresh>
);

function Board({ slug, zone }: { slug: string; zone: string }) {
  const t = useTranslations('shifts');
  return <SignedIn invite={t('signIn')}>{() => <Shifts slug={slug} zone={zone} />}</SignedIn>;
}

function Shifts({ slug, zone }: { slug: string; zone: string }) {
  const t = useTranslations('shifts');
  const now = useNow();
  const list = useInfiniteQuery(openShiftsQuery(slug));
  if (list.isPending) return <Loading />;
  if (!list.data) return <Trouble error={list.error} />;
  const shifts = list.data.pages.flatMap((p) => p.items);
  if (!shifts.length) return <p>{t('none')}</p>;
  return (
    <>
      <ul className="divide-y divide-line border-y border-line">
        {shifts.map((s) => (
          <OneShift key={s.id} shift={s} mine={s.mine} zone={zone} slug={slug} now={now} />
        ))}
      </ul>
      <ShowMore query={list}>{t('more')}</ShowMore>
    </>
  );
}

/** One shift with your own place on it. Without a slug it can be left but not taken again. */
export function OneShift({
  shift,
  mine,
  zone,
  slug,
  now,
}: {
  shift: MyShift['shift'];
  mine: { id: string; status: Shape<'MyShift'>['status'] } | null;
  zone: string;
  slug: string | null;
  now: number;
}) {
  const t = useTranslations();
  const refresh = [MINE];
  const offer = useWrite(
    () => ask(api.POST('/v1/me/shifts', { body: { slug: slug ?? '', shiftId: shift.id } })),
    { refresh },
  );
  const leave = useWrite(
    () =>
      ask(api.POST('/v1/me/shifts/{id}/withdrawal', { params: { path: { id: mine?.id ?? '' } } })),
    { refresh },
  );
  const [start, end] = [Date.parse(shift.startsAt), Date.parse(shift.endsAt)];
  const active = mine?.status === 'asked' || mine?.status === 'confirmed';
  const wanted = shift.confirmed < shift.people;
  return (
    <li className="py-4">
      <h3 className="text-lg">
        <bdi>{shift.role}</bdi>
      </h3>
      <p>
        {longDate(t, localDateAt(start, zone))}
        <br />
        {t('event.between', {
          from: ltr(localClockAt(start, zone)),
          until: ltr(localClockAt(end, zone)),
        })}
      </p>
      <p>
        {t('shifts.meet')}: <bdi>{shift.meet}</bdi>
      </p>
      {shift.needs && (
        <p>
          {t('shifts.needs')}: <bdi>{shift.needs}</bdi>
        </p>
      )}
      <p className="text-quiet">
        {t('shifts.people', {
          confirmed: ltr(String(shift.confirmed)),
          people: ltr(String(shift.people)),
        })}
      </p>
      {(mine || shift.cancelled) && (
        <p role="status" className="mt-1 font-semibold">
          {t(`shifts.status.${shift.cancelled ? 'cancelled' : (mine?.status ?? 'asked')}`)}
        </p>
      )}
      <Trouble error={offer.error} />
      {!shift.cancelled && start > now && (
        <div className="mt-3">
          {active ? (
            <Ask
              open={t('shifts.back')}
              title={t('shifts.backTitle')}
              act={t('shifts.backYes')}
              back={t('booking.keep')}
              busy={leave.isPending}
              run={() => leave.mutateAsync(undefined)}
            >
              <p>{t('shifts.backHelp')}</p>
            </Ask>
          ) : (
            slug &&
            wanted && (
              <button
                type="button"
                className="button button-main"
                aria-disabled={offer.isPending}
                onClick={() => {
                  if (!offer.isPending) offer.mutate(undefined);
                }}
              >
                {t(mine ? 'shifts.again' : 'shifts.offer')}
              </button>
            )
          )}
        </div>
      )}
    </li>
  );
}
