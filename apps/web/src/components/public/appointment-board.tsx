'use client';
import { useId, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { APPOINTMENT_KINDS, localClockAt, localDateAt, type AppointmentKind } from '@mosque/domain';
import { MINE, openTimesQuery, useNow, type MyAppointment } from '@/lib/community';
import { longDate, ltr } from '@/lib/format';
import { api, ask, Refused, useDecisionKey, useWrite, type Shape } from '@/lib/staff-api';
import { useMailChoice } from './mail-choice';
import { Ask, Fresh, Loading, ShowMore, SignedIn, Trouble } from './member';

type OpenTime = Shape<'OpenTime'>;
interface Props {
  slug: string;
  zone: string;
}
export const AppointmentBoard = (props: Props) => (
  <Fresh>
    <Board {...props} />
  </Fresh>
);

function Board(props: Props) {
  return (
    <SignedIn invite={useTranslations('appointments')('signIn')}>
      {() => <Choose {...props} />}
    </SignedIn>
  );
}

/** The form is gone by then, so the keyboard and a screen reader go on from the result. */
const focus = (heading: HTMLElement | null) => heading?.focus();

function Choose({ slug, zone }: Props) {
  const t = useTranslations('appointments');
  const [kind, setKind] = useState<AppointmentKind | null>(null);
  const [made, setMade] = useState<MyAppointment | null>(null);
  const now = useNow();
  if (made)
    return (
      <section className="rounded-md border border-line bg-paper p-4 sm:p-5">
        <h2 ref={focus} tabIndex={-1} className="text-xl outline-none">
          {t('taken')}
        </h2>
        <OwnAppointment appointment={made} zone={zone} now={now} changed={setMade} />
        <a className="button mt-4" href={`/account?at=${slug}`}>
          {t('yours')}
        </a>
      </section>
    );
  return (
    <>
      <fieldset className="mb-6">
        <legend className="mb-2 font-head text-xl font-semibold">{t('kindTitle')}</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {APPOINTMENT_KINDS.map((k) => (
            <label
              key={k}
              className="flex min-h-14 cursor-pointer items-center gap-3 rounded-md border border-line bg-white px-4 has-checked:border-leaf has-checked:bg-paper has-checked:font-semibold"
            >
              <input
                type="radio"
                name="kind"
                className="size-5 shrink-0 accent-leaf"
                checked={kind === k}
                onChange={() => setKind(k)}
              />
              {t(`kind.${k}`)}
            </label>
          ))}
        </div>
      </fieldset>
      {kind === 'nikah' && (
        <p className="mb-6 max-w-2xl border-s-4 border-gold bg-paper px-4 py-3">{t('nikahHelp')}</p>
      )}
      {/* A new kind starts with an empty form. */}
      {kind && <Times key={kind} slug={slug} zone={zone} kind={kind} done={setMade} />}
    </>
  );
}

function Times({
  slug,
  zone,
  kind,
  done,
}: Props & { kind: AppointmentKind; done: (made: MyAppointment) => void }) {
  const t = useTranslations();
  const id = useId();
  const now = useNow();
  const keyFor = useDecisionKey();
  const mail = useMailChoice(slug);
  const list = useInfiniteQuery(openTimesQuery(slug, kind));
  const [timeId, setTimeId] = useState('');
  const [people, setPeople] = useState('1');
  const [phone, setPhone] = useState('');
  const take = useWrite(
    async () => {
      await mail.save();
      const body = { slug, timeId, people: Number(people), phone: phone.trim() || null };
      return ask(
        api.POST('/v1/me/appointments', {
          params: { header: { 'idempotency-key': keyFor(body) } },
          body,
        }),
      );
    },
    { refresh: [MINE], done },
  );
  if (list.isPending) return <Loading />;
  if (!list.data) return <Trouble error={list.error} />;
  const times = list.data.pages
    .flatMap((p) => p.items)
    .filter((time) => Date.parse(time.startsAt) > now);
  const dayOf = (time: OpenTime) => localDateAt(Date.parse(time.startsAt), zone);
  const days = [...new Set(times.map(dayOf))];
  // Another visitor may have taken the chosen one while this page was open.
  const chosen = times.some((time) => time.id === timeId);
  const badPhone =
    take.error instanceof Refused && take.error.issues.some((i) => i.path.endsWith('phone'));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!take.isPending && chosen) take.mutate(undefined);
      }}
    >
      <h2 className="mb-2 text-xl">{t('appointments.timeTitle')}</h2>
      {!times.length && <p>{t('appointments.none')}</p>}
      {days.map((date) => (
        <fieldset key={date} className="border-t border-line py-3">
          <legend className="float-start mb-1 w-full font-semibold">{longDate(t, date)}</legend>
          <div className="clear-both flex flex-wrap gap-2">
            {times
              .filter((time) => dayOf(time) === date)
              .map((time) => (
                <label
                  key={time.id}
                  className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-line bg-white px-3 has-checked:border-leaf has-checked:bg-paper has-checked:font-semibold"
                >
                  <input
                    type="radio"
                    name="time"
                    required
                    className="size-5 shrink-0 accent-leaf"
                    checked={time.id === timeId}
                    onChange={() => {
                      setTimeId(time.id);
                      take.reset();
                    }}
                  />
                  <bdi>
                    {t('appointments.at', {
                      time: ltr(localClockAt(Date.parse(time.startsAt), zone)),
                      place: time.place,
                    })}
                  </bdi>
                </label>
              ))}
          </div>
        </fieldset>
      ))}
      <ShowMore query={list}>{t('appointments.more')}</ShowMore>
      {!chosen && <Trouble error={take.error} />}
      {chosen && (
        <div className="mt-6 max-w-xl border-t border-line pt-5">
          <label htmlFor={`${id}-people`} className="mb-1 block font-semibold">
            {t('appointments.people')}
          </label>
          <input
            id={`${id}-people`}
            type="number"
            inputMode="numeric"
            required
            min={1}
            max={200}
            className="field max-w-28"
            value={people}
            onChange={(e) => setPeople(e.target.value)}
          />
          <label htmlFor={`${id}-phone`} className="mb-1 mt-4 block font-semibold">
            {t('appointments.phone')}
          </label>
          <p id={`${id}-phone-help`} className="mb-1 text-[0.93em] text-quiet">
            {t('appointments.phoneHelp')}
          </p>
          <input
            id={`${id}-phone`}
            type="tel"
            autoComplete="tel"
            dir="ltr"
            maxLength={20}
            aria-invalid={badPhone || undefined}
            aria-describedby={`${id}-phone-help${badPhone ? ` ${id}-phone-error` : ''}`}
            className="field max-w-xs"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
          {badPhone && (
            <p id={`${id}-phone-error`} role="alert" className="mt-1 font-medium text-alert">
              {t('appointments.phoneWrong')}
            </p>
          )}
          {mail.field}
          {!badPhone && <Trouble error={take.error} />}
          <button
            type="submit"
            aria-disabled={take.isPending}
            className={`button button-main mt-4 ${take.isPending ? 'opacity-70' : ''}`}
          >
            {t('appointments.take')}
          </button>
          <p className="mt-3 text-sm text-quiet">{t('appointments.sees')}</p>
        </div>
      )}
    </form>
  );
}

/** One appointment and the way to give it back. */
export function OwnAppointment({
  appointment,
  zone,
  now,
  changed,
}: {
  appointment: Shape<'MyAppointment'>;
  zone: string;
  now: number;
  changed?: (next: MyAppointment) => void;
}) {
  const t = useTranslations();
  const { id, status, people, site, time } = appointment;
  const give = useWrite(
    () => ask(api.POST('/v1/me/appointments/{id}/cancellation', { params: { path: { id } } })),
    { refresh: [MINE], ...(changed ? { done: changed } : {}) },
  );
  const start = Date.parse(time.startsAt);
  return (
    <>
      <p>
        {t(`appointments.kind.${time.kind}`)}
        {site && (
          <>
            {' · '}
            <bdi>{site.name}</bdi>
          </>
        )}
        <br />
        {longDate(t, localDateAt(start, zone))} ·{' '}
        <bdi>
          {t('appointments.at', { time: ltr(localClockAt(start, zone)), place: time.place })}
        </bdi>
      </p>
      <p role="status" className="mt-1 font-semibold">
        {t(`appointments.status.${status}`)}
        {status === 'booked' && (
          <span className="font-normal"> · {t('appointments.count', { count: people })}</span>
        )}
      </p>
      {status === 'booked' && start > now && (
        <div className="mt-3">
          <Ask
            open={t('appointments.give')}
            title={t('appointments.giveTitle')}
            act={t('appointments.giveYes')}
            back={t('booking.keep')}
            busy={give.isPending}
            run={() => give.mutateAsync(undefined)}
          >
            <p>{t('appointments.giveHelp')}</p>
          </Ask>
        </div>
      )}
    </>
  );
}
