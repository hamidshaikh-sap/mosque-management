'use client';
import { useEffect, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { localClockAt, MESSAGE_CHANNELS, MESSAGE_TOPICS, QUIET, UK_ZONE } from '@mosque/domain';
import { directionOf } from '@/i18n/languages';
import {
  chooseMessages,
  messagesQuery,
  MINE,
  myAppointmentsQuery,
  myBookingsQuery,
  myShiftsQuery,
  useNow,
  type MessageChoice,
} from '@/lib/community';
import { longDate, ltr } from '@/lib/format';
import { allowPush, pushState, stopPush, type PushState } from '@/lib/push';
import { api, ask, useWrite, type Me } from '@/lib/staff-api';
import { OwnAppointment } from './appointment-board';
import { OwnBooking } from './booking-panel';
import { Fresh, Loading, ShowMore, SignedIn, Trouble } from './member';
import { MyChildren } from './my-child';
import { OneShift } from './shift-board';

/** Everything a member arranged with any mosque. The slug is the mosque they came from. */
export function Account({ slug }: { slug: string | null }) {
  const t = useTranslations('account');
  return (
    <Fresh>
      <SignedIn invite={t('signIn')}>{(me) => <Page me={me} slug={slug} />}</SignedIn>
    </Fresh>
  );
}

function Page({ me, slug }: { me: Me; slug: string | null }) {
  const t = useTranslations('account');
  const leave = useWrite(
    async () => {
      // The next person at this browser must not see messages meant for this one.
      await stopPush().catch(() => undefined);
      return ask(api.POST('/v1/auth/logout'));
    },
    { done: ({ redirectTo }) => location.assign(redirectTo ?? '/sign-in?problem=signed_out') },
  );
  return (
    <>
      <div className="mb-8 flex flex-wrap items-center gap-x-6 gap-y-2">
        <p>
          <bdi>{t('signedIn', { name: me.displayName })}</bdi>
        </p>
        <button type="button" className="button" onClick={() => leave.mutate(undefined)}>
          {leave.isPending ? t('loading') : t('signOut')}
        </button>
      </div>
      <Trouble error={leave.error} />
      <div className="grid gap-10 lg:grid-cols-[3fr_2fr]">
        <div className="grid content-start gap-10">
          <MyChildren />
          <Bookings />
          <Appointments />
          <Shifts />
        </div>
        <div className="grid content-start gap-10">
          <Messages slug={slug} />
        </div>
      </div>
    </>
  );
}

function Bookings() {
  const t = useTranslations();
  const now = useNow();
  const list = useInfiniteQuery(myBookingsQuery(useLocale()));
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <section>
      <h2 className="mb-3 text-2xl">{t('account.bookings')}</h2>
      {list.isPending && <Loading />}
      <Trouble error={list.error} />
      {list.data && !items.length && (
        <>
          <p className="mb-3">{t('account.noBookings')}</p>
          <a className="button" href="/events">
            {t('account.find')}
          </a>
        </>
      )}
      <ul className="divide-y divide-line border-line [&:not(:empty)]:border-y">
        {items.map((b) => {
          const start = Date.parse(b.event.startsAt);
          const written = { lang: b.event.language, dir: directionOf(b.event.language) };
          return (
            <li key={b.id} className="pt-4">
              <h3 className="text-lg">
                {b.site ? (
                  <a href={`/m/${b.site.slug}/events/${b.event.id}`} {...written}>
                    {b.event.title}
                  </a>
                ) : (
                  <span {...written}>{b.event.title}</span>
                )}
              </h3>
              <p>
                {longDate(t, b.event.date)} · {ltr(localClockAt(start, UK_ZONE))}
                {b.site && (
                  <>
                    {' · '}
                    <bdi>{b.site.name}</bdi>
                  </>
                )}
              </p>
              <OwnBooking
                booking={b}
                zone={UK_ZONE}
                slug={b.site?.slug ?? null}
                open={start > now}
              />
            </li>
          );
        })}
      </ul>
      <ShowMore query={list}>{t('account.older')}</ShowMore>
    </section>
  );
}

/** Many mosques offer none, so this part appears only for somebody who has one. */
function Appointments() {
  const t = useTranslations('account');
  const now = useNow();
  const list = useInfiniteQuery(myAppointmentsQuery);
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  if (!items.length && !list.error) return null;
  return (
    <section>
      <h2 className="mb-3 text-2xl">{t('appointments')}</h2>
      <Trouble error={list.error} />
      <ul className="divide-y divide-line border-line [&:not(:empty)]:border-y">
        {items.map((a) => (
          <li key={a.id} className="py-4">
            <OwnAppointment appointment={a} zone={UK_ZONE} now={now} />
          </li>
        ))}
      </ul>
      <ShowMore query={list}>{t('older')}</ShowMore>
    </section>
  );
}

function Shifts() {
  const t = useTranslations('account');
  const now = useNow();
  const list = useInfiniteQuery(myShiftsQuery);
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <section>
      <h2 className="mb-3 text-2xl">{t('shifts')}</h2>
      {list.isPending && <Loading />}
      <Trouble error={list.error} />
      {list.data && !items.length && <p>{t('noShifts')}</p>}
      <ul className="divide-y divide-line border-line [&:not(:empty)]:border-y">
        {items.map((s) => (
          <OneShift
            key={s.id}
            shift={s.shift}
            mine={s}
            zone={UK_ZONE}
            slug={s.site?.slug ?? null}
            now={now}
          />
        ))}
      </ul>
      <ShowMore query={list}>{t('older')}</ShowMore>
    </section>
  );
}

function Messages({ slug }: { slug: string | null }) {
  const t = useTranslations('account');
  const query = useQuery(messagesQuery(slug));
  const push = usePush(query.data?.pushKey ?? null);
  if (!query.data)
    return (
      <section>
        <h2 className="mb-3 text-2xl">{t('messages')}</h2>
        {query.isPending ? <Loading /> : <Trouble error={query.error} />}
      </section>
    );
  const { items, operator, pushKey } = query.data;
  const operators = new Map(items.map((i) => [i.orgId, i.operator]));
  if (operator) operators.set(operator.orgId, operator.name);
  return (
    <>
      <section>
        <h2 className="mb-3 text-2xl">{t('messages')}</h2>
        <p className="mb-4">{t('messagesHelp', { from: ltr(QUIET.from), until: ltr(QUIET.to) })}</p>
        {operators.size === 0 && <p>{t('noOperator')}</p>}
        {[...operators].map(([orgId, name]) => (
          <section key={orgId} className="mb-6">
            <h3 className="text-lg">{t('from', { name })}</h3>
            {MESSAGE_TOPICS.map((topic) => (
              <Topic
                key={topic}
                orgId={orgId}
                topic={topic}
                items={items.filter((i) => i.orgId === orgId && i.topic === topic)}
                withPush={pushKey !== null}
              />
            ))}
          </section>
        ))}
      </section>
      {pushKey && <PushSection push={push} />}
    </>
  );
}

function Topic({
  orgId,
  topic,
  items,
  withPush,
}: {
  orgId: string;
  topic: MessageChoice['topic'];
  items: MessageChoice[];
  withPush: boolean;
}) {
  const t = useTranslations('account');
  const choose = useWrite(chooseMessages, { refresh: [[...MINE, 'messages']] });
  // What was just pressed counts at once. The answer from the service then takes over.
  const [pressed, setPressed] = useState<Pick<MessageChoice, 'channel' | 'wanted'> | null>(null);
  return (
    <fieldset className="border-t border-line py-3">
      <legend className="float-start mb-1 w-full">{t(`topic.${topic}`)}</legend>
      <div className="clear-both flex flex-wrap items-center gap-x-6">
        {MESSAGE_CHANNELS.filter((c) => c === 'email' || withPush).map((channel) => {
          const known =
            pressed?.channel === channel ? pressed : items.find((i) => i.channel === channel);
          const wanted = known?.wanted ?? false;
          return (
            <label key={channel} className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                className="size-5 accent-leaf"
                checked={wanted}
                onChange={(e) => {
                  if (pressed) return;
                  const next = { channel, wanted: e.target.checked };
                  setPressed(next);
                  choose.mutate({ orgId, topic, ...next }, { onSettled: () => setPressed(null) });
                }}
              />
              {t(`channel.${channel}`)}
            </label>
          );
        })}
        <span role="status" className="text-sm text-quiet">
          {choose.isSuccess && t('saved')}
        </span>
      </div>
      <Trouble error={choose.error} />
    </fieldset>
  );
}

type Push = ReturnType<typeof usePush>;
function usePush(key: string | null) {
  const [state, setState] = useState<PushState | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (key) pushState().then(setState, setError);
  }, [key]);
  const run = (act: () => Promise<PushState>) => {
    setBusy(true);
    setError(null);
    void act()
      .then(setState, setError)
      .finally(() => setBusy(false));
  };
  return {
    state,
    error,
    busy,
    allow: () => key && run(() => allowPush(key)),
    stop: () => run(stopPush),
  };
}

function PushSection({ push }: { push: Push }) {
  const t = useTranslations('account');
  const { state, busy } = push;
  return (
    <section>
      <h2 className="mb-2 text-xl">{t('push')}</h2>
      <p className="mb-3">{t('pushHelp')}</p>
      <p role="status" className="mb-3 empty:hidden">
        {state === 'missing' && t('pushMissing')}
        {state === 'blocked' && t('pushBlocked')}
        {state === 'on' && t('pushActive')}
      </p>
      <Trouble error={push.error} />
      {(state === 'on' || state === 'off') && (
        <button
          type="button"
          className="button"
          aria-disabled={busy}
          onClick={() => {
            if (!busy) (state === 'on' ? push.stop : push.allow)();
          }}
        >
          {state === 'on' ? t('pushOff') : t('pushOn')}
        </button>
      )}
    </section>
  );
}
