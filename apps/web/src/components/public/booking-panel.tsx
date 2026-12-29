'use client';
import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { localClockAt, localDateAt } from '@mosque/domain';
import {
  chooseMessages,
  eventDateQuery,
  eventsKey,
  messagesQuery,
  MINE,
  ownBookingQuery,
  placesText,
  useNow,
  type Booking,
  type EventDate,
} from '@/lib/community';
import { longDate, ltr } from '@/lib/format';
import { api, ask, useDecisionKey, useWrite } from '@/lib/staff-api';
import { Ask, Fresh, Loading, SignedIn, Trouble } from './member';

interface Props {
  slug: string;
  phone: string;
  zone: string;
  first: EventDate;
  drawnAt: number;
}
export const BookingPanel = (props: Props) => (
  <Fresh>
    <Panel {...props} />
  </Fresh>
);

function Panel({ slug, phone, zone, first, drawnAt }: Props) {
  const t = useTranslations();
  const locale = useLocale();
  const now = useNow(drawnAt);
  const { data: date } = useQuery(eventDateQuery(slug, locale, first, drawnAt));
  if (!date.booking) return null;
  const open = !date.cancelled && Date.parse(date.startsAt) > now;
  const help = (
    <>
      <p className="mt-3">{t('booking.office', { phone: ltr(phone) })}</p>
      <p className="mt-2 text-sm text-quiet">{t('booking.sees')}</p>
    </>
  );
  return (
    <section className="rounded-md border border-line bg-paper p-4 sm:p-5">
      <h2 className="text-xl">{t('booking.title')}</h2>
      {open && (
        <p aria-live="polite" className="mb-4 mt-1 text-lg">
          {placesText(t, date)}
        </p>
      )}
      <SignedIn invite={t('booking.signIn')} help={help}>
        {() => <Yours slug={slug} date={date} zone={zone} open={open} />}
      </SignedIn>
    </section>
  );
}

const ACTIVE = ['waiting', 'offered', 'booked'];
function Yours({
  slug,
  date,
  zone,
  open,
}: {
  slug: string;
  date: EventDate;
  zone: string;
  open: boolean;
}) {
  const own = useQuery(ownBookingQuery(date.id, useLocale()));
  if (own.isPending) return <Loading />;
  if (own.data === undefined) return <Trouble error={own.error} />;
  const active = own.data !== null && ACTIVE.includes(own.data.status);
  return (
    <>
      {own.data && <OwnBooking booking={own.data} zone={zone} slug={slug} open={open} />}
      {open && !active && <BookForm slug={slug} date={date} />}
    </>
  );
}

function BookForm({ slug, date }: { slug: string; date: EventDate }) {
  const t = useTranslations('booking');
  const locale = useLocale();
  const id = useId();
  const keyFor = useDecisionKey();
  const messages = useQuery(messagesQuery(slug));
  const [seats, setSeats] = useState(1);
  const [mail, setMail] = useState(false);
  const operator = messages.data?.operator;
  const book = useWrite(
    async (queue: boolean) => {
      // First, so that a booking never exists without the messages that were asked for with it.
      if (mail && operator)
        await chooseMessages({
          orgId: operator.orgId,
          topic: 'bookings',
          channel: 'email',
          wanted: true,
        });
      const body = { slug, dateId: date.id, seats, queue };
      return ask(
        api.POST('/v1/me/bookings', {
          params: { header: { 'idempotency-key': keyFor(body) }, query: { language: locale } },
          body,
        }),
      );
    },
    { refresh: [eventsKey(slug), MINE] },
  );
  if (!date.booking) return null;
  const fits = seats <= date.booking.left && !isFull(book.error);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!book.isPending) book.mutate(!fits);
      }}
    >
      <label htmlFor={`${id}-seats`} className="mb-1 block font-semibold">
        {t('seats')}
      </label>
      <select
        id={`${id}-seats`}
        className="field max-w-28"
        value={seats}
        onChange={(e) => {
          setSeats(Number(e.target.value));
          book.reset();
        }}
      >
        {Array.from({ length: date.booking.maxSeats }, (_, i) => (
          <option key={i} value={i + 1}>
            {i + 1}
          </option>
        ))}
      </select>
      {operator && !hears(messages.data) && (
        <div className="mt-4 flex min-h-11 items-start gap-3">
          <input
            id={`${id}-mail`}
            type="checkbox"
            checked={mail}
            onChange={(e) => setMail(e.target.checked)}
            aria-describedby={`${id}-mail-help`}
            className="mt-1 size-5 shrink-0 accent-leaf"
          />
          <div>
            <label htmlFor={`${id}-mail`}>{t('mail', { name: operator.name })}</label>
            <p id={`${id}-mail-help`} className="text-sm text-quiet">
              {t('mailHelp')}
            </p>
          </div>
        </div>
      )}
      {!fits && !book.error && <p className="mt-4">{t('fullHelp')}</p>}
      <Trouble error={book.error} />
      <button
        type="submit"
        aria-disabled={book.isPending}
        className={`button button-main mt-4 ${book.isPending ? 'opacity-70' : ''}`}
      >
        {fits ? t('book') : t('join')}
      </button>
      <p className="mt-3 text-sm text-quiet">{t('sees')}</p>
    </form>
  );
}
const isFull = (error: unknown) => (error as { code?: string } | null)?.code === 'full';
const hears = (
  messages:
    | {
        items: { topic: string; wanted: boolean; orgId: string }[];
        operator: { orgId: string } | null;
      }
    | undefined,
) =>
  messages?.items.some(
    (m) => m.topic === 'bookings' && m.wanted && m.orgId === messages.operator?.orgId,
  ) ?? false;

/** One booking and what its owner can do with it now. */
export function OwnBooking({
  booking,
  zone,
  slug,
  open,
}: {
  booking: Booking;
  zone: string;
  slug: string | null;
  open: boolean;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const { id, seats, offerEndsAt } = booking;
  const messages = useQuery({ ...messagesQuery(slug), enabled: slug !== null });
  const refresh = [...(slug ? [eventsKey(slug)] : []), MINE];
  const params = { path: { id }, query: { language: locale } };
  const accept = useWrite(() => ask(api.POST('/v1/me/bookings/{id}/acceptance', { params })), {
    refresh,
  });
  const cancel = useWrite(() => ask(api.POST('/v1/me/bookings/{id}/cancellation', { params })), {
    refresh,
  });
  const status = booking.event.cancelled ? 'dateCancelled' : booking.status;
  const active = open && ACTIVE.includes(status);
  const ends = offerEndsAt ? Date.parse(offerEndsAt) : null;
  return (
    <div className="mb-4">
      <p role="status" className="font-semibold">
        {t(`booking.status.${status}`)}
        {active && <span className="font-normal"> · {t('booking.count', { count: seats })}</span>}
      </p>
      {active && status === 'offered' && ends !== null && (
        <p className="mt-1">
          {t('booking.held', {
            time: ltr(localClockAt(ends, zone)),
            date: longDate(t, localDateAt(ends, zone)),
          })}
        </p>
      )}
      {active && status !== 'booked' && messages.data && !hears(messages.data) && (
        <p className="mt-1">{t('booking.noMail')}</p>
      )}
      <Trouble error={accept.error} />
      {active && (
        <div className="mt-3 flex flex-wrap gap-3">
          {status === 'offered' && (
            <button
              type="button"
              className="button button-main"
              aria-disabled={accept.isPending}
              onClick={() => {
                if (!accept.isPending) accept.mutate(undefined);
              }}
            >
              {t('booking.accept')}
            </button>
          )}
          <Ask
            open={t(
              status === 'booked'
                ? 'booking.cancel'
                : status === 'waiting'
                  ? 'booking.leave'
                  : 'booking.refuse',
            )}
            title={t('booking.cancelTitle')}
            act={t('booking.cancelYes')}
            back={t('booking.keep')}
            busy={cancel.isPending}
            run={() => cancel.mutateAsync(undefined)}
          >
            <p>{t('booking.cancelHelp')}</p>
          </Ask>
        </div>
      )}
    </div>
  );
}
